/**
 * The role check here is UX only — the boundary is in the server functions and
 * the api-key plugin's own membership check. This page just avoids showing a
 * form that would be refused.
 */
import { IconAlertTriangle, IconCircleCheck, IconKey, IconPlus, IconX } from "@tabler/icons-react";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { intlLocale, tl } from "@workspace/i18n";
import { orgLinkParams } from "@workspace/lib/app-urls";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardTitle } from "@workspace/ui/components/card";
import {
	Combobox,
	ComboboxChip,
	ComboboxChips,
	ComboboxChipsInput,
	ComboboxContent,
	ComboboxEmpty,
	ComboboxItem,
	ComboboxList,
	ComboboxValue,
	useComboboxAnchor,
} from "@workspace/ui/components/combobox";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Separator } from "@workspace/ui/components/separator";
import { Spinner } from "@workspace/ui/components/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@workspace/ui/components/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@workspace/ui/components/tooltip";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import { CopyField } from "@/components/copy-button";
import { DemoModeAlert } from "@/components/demo-mode-alert";
import { useDeploymentFeatures } from "@/hooks/use-deployment-features";
import { useIsTruncated } from "@/hooks/use-is-truncated";
import { useOrganization } from "@/hooks/use-organizations";
import { API_SCOPES } from "@/lib/api/scopes";
import { trackEvent } from "@/lib/posthog";
import { pageHead } from "@/lib/route-head";
import {
	type ApiKeyAccess,
	type ApiKeySummary,
	type ApiKeysPageData,
	createApiKeyFn,
	listApiKeysFn,
	revokeApiKeyFn,
} from "@/server/api-keys";

export const Route = createFileRoute("/_authed/app/org/$org/settings/api-keys")({
	loader: ({ context }): Promise<ApiKeysPageData> =>
		listApiKeysFn({ data: { organizationId: context.organization.id } }),
	staticData: { crumb: "Clés API" },
	head: pageHead({ description: "Créez et révoquez les clés API de cette organisation." }),
	component: ApiKeysSettingsPage,
});

const ACCESS_LABELS: Record<ApiKeyAccess, string> = {
	read: "Read",
	write: "Read/Write",
};

function formatDate(value: string | null, empty = "—"): string {
	return value
		? new Date(value).toLocaleDateString(intlLocale(), { year: "numeric", month: "short", day: "numeric" })
		: empty;
}

/** Disabled or past its expiry: either way it no longer authenticates anything. */
function isActive(key: ApiKeySummary): boolean {
	if (!key.enabled) return false;
	return !(key.expiresAt && new Date(key.expiresAt).getTime() < Date.now());
}

/** Why it stopped authenticating: the act somebody took if there was one, the
 * expiry that overtook it otherwise. */
const REVOCATION_REASONS: Record<string, () => string> = {
	"left-organization": () =>
		tl("Révoquée : son auteur a quitté l’organisation", "Revoked: its creator left the organization"),
	"lost-admin-role": () =>
		tl("Révoquée : son auteur n’est plus administrateur", "Revoked: its creator is no longer an admin"),
	banned: () => tl("Révoquée : son auteur a été suspendu", "Revoked: its creator was suspended"),
	"user-removed": () =>
		tl("Révoquée : le compte de son auteur a été supprimé", "Revoked: its creator’s account was deleted"),
	"unknown-issuer": () =>
		tl(
			"Révoquée : créée hors de cette page, sans auteur connu",
			"Revoked: created outside this page, by no known creator",
		),
};

function inactiveReason(key: ApiKeySummary): string {
	if (key.enabled) return tl(`Expirée le ${formatDate(key.expiresAt)}`, `Expired ${formatDate(key.expiresAt)}`);
	return REVOCATION_REASONS[key.revokedReason ?? ""]?.() ?? tl("Révoquée", "Revoked");
}

function ApiKeysSettingsPage() {
	const { keys, brands, expiryOptions, defaultExpiryDays, canManage: isKeyAdmin, organization } = Route.useLoaderData();
	const readOnly = useDeploymentFeatures()?.readOnly ?? false;
	const canManage = isKeyAdmin && !readOnly;
	const linkParams = orgLinkParams(useOrganization());
	const router = useRouter();

	const [creatingOpen, setCreatingOpen] = useState(false);
	const [revokeTarget, setRevokeTarget] = useState<ApiKeySummary | null>(null);
	const [revoking, setRevoking] = useState(false);
	const [revokeError, setRevokeError] = useState<string | null>(null);
	/** Shown once and never again — only the hash is stored. */
	const [issuedKey, setIssuedKey] = useState<string | null>(null);

	async function handleCreated(key: string) {
		setIssuedKey(key);
		setCreatingOpen(false);
		await router.invalidate();
	}

	async function handleRevoke(keyId: string) {
		setRevokeError(null);
		setRevoking(true);
		try {
			await revokeApiKeyFn({ data: { organizationId: organization.id, keyId } });
			setRevokeTarget(null);
			await router.invalidate();
		} catch (err) {
			setRevokeError(err instanceof Error ? err.message : "Impossible de révoquer la clé API");
		} finally {
			setRevoking(false);
		}
	}

	const brandNames = new Map(brands.map((brand) => [brand.id, brand.name]));
	const active = keys.filter(isActive);
	const inactive = keys.filter((key) => !isActive(key));
	const toReview = active.filter((key) => key.needsReview);

	return (
		<div className="max-w-6xl space-y-8">
			<header className="space-y-1">
				<h1 className="text-3xl font-bold">Clés API</h1>
				<p className="max-w-2xl text-muted-foreground">
					Les clés authentifient l’{" "}
					<Link to="/app/org/$org/settings/api" params={linkParams} className="underline underline-offset-4">
						API REST
					</Link>{" "}
					et la{" "}
					<Link to="/app/org/$org/settings/mcp" params={linkParams} className="underline underline-offset-4">
						MCP
					</Link>{" "}
					et les connexions de cette organisation.
				</p>
			</header>

			{issuedKey && <IssuedKeyCard value={issuedKey} />}

			{toReview.length > 0 && (
				<Alert>
					<IconAlertTriangle />
					<AlertTitle>{tl("Clés à revoir", "Keys to Review")}</AlertTitle>
					<AlertDescription>
						{tl(
							`${toReview.length} clé(s) ont été créées avant que Mentazia n’enregistre leur auteur. Elles fonctionnent toujours, mais ne seront pas révoquées automatiquement au départ de leur auteur : remplacez-les par de nouvelles clés, puis révoquez-les.`,
							`${toReview.length} key(s) were created before Mentazia recorded who made them. They still work, but won’t be revoked automatically when their creator leaves: replace them with new keys, then revoke them.`,
						)}
					</AlertDescription>
				</Alert>
			)}

			<DemoModeAlert>L’accès API est désactivé en mode démo.</DemoModeAlert>

			{!isKeyAdmin && !readOnly && (
				<Alert className="border-yellow-200 bg-yellow-50 text-yellow-800">
					<IconAlertTriangle />
					<AlertTitle>Accès limité</AlertTitle>
					<AlertDescription className="text-yellow-700">
						Seuls les administrateurs de l’organisation peuvent créer ou révoquer des clés.
					</AlertDescription>
				</Alert>
			)}

			<section className="space-y-3">
				<div className="flex flex-wrap items-center justify-between gap-3">
					<h2 className="text-lg font-semibold">Actives</h2>
					{canManage && (
						<Button type="button" size="sm" onClick={() => setCreatingOpen(true)}>
							<IconPlus className="size-4" />
							Ajouter une clé
						</Button>
					)}
				</div>

				{active.length === 0 ? (
					<EmptyKeys
						canManage={canManage}
						readOnly={readOnly}
						hasInactive={inactive.length > 0}
						onCreate={() => setCreatingOpen(true)}
					/>
				) : (
					<KeyTable
						keys={active}
						brandNames={brandNames}
						onRevoke={
							canManage
								? (key) => {
										setRevokeError(null);
										setRevokeTarget(key);
									}
								: undefined
						}
					/>
				)}
			</section>

			{inactive.length > 0 && (
				<section className="space-y-3">
					<div className="space-y-1">
						<h2 className="text-lg font-semibold text-muted-foreground">Inactives</h2>
						<p className="text-sm text-muted-foreground">Révoquées ou expirées : elles n’authentifient plus rien.</p>
					</div>
					<KeyTable keys={inactive} brandNames={brandNames} inactive />
				</section>
			)}

			<Dialog open={creatingOpen} onOpenChange={setCreatingOpen}>
				<DialogContent className="flex max-h-[85vh] flex-col gap-4 sm:max-w-2xl">
					<DialogHeader className="shrink-0">
						<DialogTitle>Créer une clé</DialogTitle>
					</DialogHeader>
					<CreateKeyForm
						organizationId={organization.id}
						brands={brands}
						expiryOptions={expiryOptions}
						defaultExpiryDays={defaultExpiryDays}
						onCreated={handleCreated}
						onCancel={() => setCreatingOpen(false)}
					/>
				</DialogContent>
			</Dialog>

			<Dialog
				open={revokeTarget !== null}
				onOpenChange={(open) => {
					if (!open && !revoking) setRevokeTarget(null);
				}}
			>
				<DialogContent>
					<DialogHeader>
						<DialogTitle>
							{tl(
								`Révoquer « ${revokeTarget?.name ?? "Clé sans nom"} » ?`,
								`Revoke “${revokeTarget?.name ?? "Untitled key"}”?`,
							)}
						</DialogTitle>
						<DialogDescription>L’accès de cette clé sera révoqué immédiatement et définitivement.</DialogDescription>
					</DialogHeader>
					{revokeError && (
						<Alert variant="destructive">
							<IconAlertTriangle />
							<AlertDescription>{revokeError}</AlertDescription>
						</Alert>
					)}
					<DialogFooter>
						<Button type="button" variant="outline" disabled={revoking} onClick={() => setRevokeTarget(null)}>
							Annuler
						</Button>
						<Button
							type="button"
							variant="destructive"
							disabled={revoking}
							onClick={() => revokeTarget && handleRevoke(revokeTarget.id)}
						>
							{revoking ? <Spinner /> : null}
							{revoking ? "Révocation…" : "Révoquer"}
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
}

function CreateKeyForm({
	organizationId,
	brands,
	expiryOptions,
	defaultExpiryDays,
	onCreated,
	onCancel,
}: {
	organizationId: string;
	brands: ApiKeysPageData["brands"];
	expiryOptions: readonly number[];
	defaultExpiryDays: number;
	onCreated: (key: string) => void;
	onCancel: () => void;
}) {
	const [name, setName] = useState("");
	const [access, setAccess] = useState<ApiKeyAccess>("read");
	const [restrictBrands, setRestrictBrands] = useState(false);
	const [selectedBrands, setSelectedBrands] = useState<string[]>([]);
	const [expiresInDays, setExpiresInDays] = useState<string>(String(defaultExpiryDays));
	const [creating, setCreating] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function handleSubmit(event: React.FormEvent) {
		event.preventDefault();
		setError(null);
		setCreating(true);
		try {
			const { key } = await createApiKeyFn({
				data: {
					organizationId,
					name,
					access,
					// Null, not `[]`: unrestricted is the absence of a restriction. The
					// server rejects `[]` rather than reading it as "all".
					brandIds: restrictBrands ? selectedBrands : null,
					expiresInDays: Number(expiresInDays),
				},
			});
			trackEvent("api_key_created", { access, restricted: restrictBrands });
			onCreated(key);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Impossible de créer la clé API");
		} finally {
			setCreating(false);
		}
	}

	return (
		<form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-4">
			<div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-1">
				{error && (
					<Alert variant="destructive">
						<IconAlertTriangle />
						<AlertDescription>{error}</AlertDescription>
					</Alert>
				)}

				<div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
					<div className="space-y-2">
						<Label htmlFor="key-name">Nom</Label>
						<Input
							id="key-name"
							placeholder="Pipeline de reporting"
							value={name}
							onChange={(event) => setName(event.target.value)}
							required
						/>
					</div>
					<div className="space-y-2">
						<Label htmlFor="key-expiry">Expire</Label>
						<Select
							items={Object.fromEntries(
								expiryOptions.map((days) => [String(days), tl(`Dans ${days} jours`, `In ${days} days`)]),
							)}
							value={expiresInDays}
							onValueChange={(value) => setExpiresInDays(value ?? String(defaultExpiryDays))}
						>
							<SelectTrigger id="key-expiry" className="w-full">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{expiryOptions.map((days) => (
									<SelectItem key={days} value={String(days)}>
										Dans {days} jours
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
				</div>

				<Separator />

				<AccessPicker access={access} onAccess={setAccess} />

				<Separator />

				<BrandPicker
					brands={brands}
					restricted={restrictBrands}
					selected={selectedBrands}
					onRestricted={setRestrictBrands}
					onSelected={setSelectedBrands}
				/>
			</div>

			<DialogFooter className="shrink-0 items-center border-t pt-4">
				<Button type="button" variant="outline" disabled={creating} onClick={onCancel}>
					Annuler
				</Button>
				<Button type="submit" disabled={creating}>
					{creating && <Spinner />}
					{creating ? "Création…" : "Créer"}
				</Button>
			</DialogFooter>
		</form>
	);
}

function AccessPicker({ access, onAccess }: { access: ApiKeyAccess; onAccess: (access: ApiKeyAccess) => void }) {
	return (
		<section className="space-y-3">
			<p className="text-sm font-medium">Accès</p>
			<Tabs value={access} onValueChange={(value) => onAccess((value ?? "read") as ApiKeyAccess)}>
				<TabsList>
					<TabsTrigger value="read">{ACCESS_LABELS.read}</TabsTrigger>
					<TabsTrigger value="write">{ACCESS_LABELS.write}</TabsTrigger>
				</TabsList>
			</Tabs>
		</section>
	);
}

function BrandPicker({
	brands,
	restricted,
	selected,
	onRestricted,
	onSelected,
}: {
	brands: ApiKeysPageData["brands"];
	restricted: boolean;
	selected: string[];
	onRestricted: (restricted: boolean) => void;
	onSelected: (brandIds: string[]) => void;
}) {
	// Ids are what the key is issued against; the combobox filters and labels
	// them by name.
	const brandIds = brands.map((brand) => brand.id);
	const names = new Map(brands.map((brand) => [brand.id, brand.name]));
	const nameOf = (id: string) => names.get(id) ?? id;

	return (
		<section className="space-y-3">
			<p className="text-sm font-medium">Accès aux marques</p>
			<Tabs value={restricted ? "custom" : "all"} onValueChange={(value) => onRestricted(value === "custom")}>
				<TabsList>
					<TabsTrigger value="all">Toutes les marques</TabsTrigger>
					<TabsTrigger value="custom">Marques spécifiques</TabsTrigger>
				</TabsList>
				<TabsContent value="all" className="pt-1 text-sm text-muted-foreground">
					Toutes les marques de l’organisation, y compris celles ajoutées plus tard.
				</TabsContent>
				<TabsContent value="custom" className="pt-1">
					{brands.length === 0 ? (
						<p className="text-sm text-muted-foreground">
							Cette organisation n’a pas encore de marque, il n’y a donc rien à restreindre.
						</p>
					) : (
						<BrandCombobox brandIds={brandIds} nameOf={nameOf} selected={selected} onSelected={onSelected} />
					)}
				</TabsContent>
			</Tabs>
		</section>
	);
}

function BrandCombobox({
	brandIds,
	nameOf,
	selected,
	onSelected,
}: {
	brandIds: string[];
	nameOf: (id: string) => string;
	selected: string[];
	onSelected: (brandIds: string[]) => void;
}) {
	const anchor = useComboboxAnchor();

	return (
		<Combobox
			multiple
			autoHighlight
			items={brandIds}
			value={selected}
			onValueChange={onSelected}
			itemToStringLabel={nameOf}
		>
			<ComboboxChips ref={anchor}>
				<ComboboxValue>
					{(ids: string[]) => (
						<>
							{ids.map((id) => (
								<ComboboxChip key={id}>{nameOf(id)}</ComboboxChip>
							))}
							<ComboboxChipsInput placeholder={ids.length === 0 ? "Rechercher une marque…" : undefined} />
						</>
					)}
				</ComboboxValue>
			</ComboboxChips>
			<ComboboxContent anchor={anchor}>
				<ComboboxEmpty>Aucune marque trouvée.</ComboboxEmpty>
				<ComboboxList>
					{(id: string) => (
						<ComboboxItem key={id} value={id}>
							{nameOf(id)}
						</ComboboxItem>
					)}
				</ComboboxList>
			</ComboboxContent>
		</Combobox>
	);
}

function IssuedKeyCard({ value }: { value: string }) {
	return (
		<Card className="flex-row flex-wrap items-center justify-between gap-3 border-emerald-500/40 bg-emerald-50/60 px-4 py-3">
			<CardTitle className="flex items-center gap-2 text-emerald-700">
				<IconCircleCheck className="size-5" />
				Clé créée
			</CardTitle>
			<CopyField value={value} label="Clé API" className="max-w-md flex-1" />
		</Card>
	);
}

/** One pill per grant, always in scope order rather than the order the key
 * happens to hold them in. */
function AccessCell({ scopes }: { scopes: readonly string[] }) {
	const held = API_SCOPES.filter((scope) => scopes.includes(scope));
	if (held.length === 0) return <span className="text-muted-foreground">Aucun accès</span>;

	return (
		<div className="flex flex-wrap gap-1">
			{held.map((scope) => (
				<Badge key={scope} variant="secondary" className="capitalize">
					{scope}
				</Badge>
			))}
		</div>
	);
}

function KeyTable({
	keys,
	brandNames,
	inactive = false,
	onRevoke,
}: {
	keys: ApiKeySummary[];
	brandNames: Map<string, string>;
	inactive?: boolean;
	onRevoke?: (key: ApiKeySummary) => void;
}) {
	return (
		<Card className={cn("gap-0 overflow-hidden py-0", inactive && "bg-muted/40 text-muted-foreground")}>
			{/* Fixed widths so the two tables line up as one grid when stacked. */}
			<Table className="min-w-[66rem] table-fixed [&_td]:px-4 [&_th]:px-4">
				<TableHeader>
					<TableRow className="hover:bg-transparent">
						<TableHead className="w-[17%]">Nom</TableHead>
						<TableHead className="w-[9%]">Clé</TableHead>
						<TableHead className="w-[11%]">Accès</TableHead>
						<TableHead className="w-[11%]">Marques</TableHead>
						<TableHead className="w-[15%]">{tl("Créée par", "Created By")}</TableHead>
						<TableHead className="w-[10%]">Créées</TableHead>
						<TableHead className="w-[10%]">Dernière utilisation</TableHead>
						<TableHead className="w-[10%]">{inactive ? "Motif" : "Expire"}</TableHead>
						<TableHead className="w-[7%] text-right">
							<span className="sr-only">Actions</span>
						</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{keys.map((key) => (
						<TableRow key={key.id}>
							<TableCell className={cn("truncate font-medium", !inactive && "text-foreground")}>
								{key.name ?? "Clé sans nom"}
							</TableCell>
							<TableCell>
								<KeyCell start={key.start} />
							</TableCell>
							<TableCell>
								<AccessCell scopes={key.scopes} />
							</TableCell>
							<TableCell>
								<BrandsCell names={key.brandIds?.map((id) => brandNames.get(id) ?? id) ?? null} />
							</TableCell>
							<TableCell>
								<CreatorCell createdBy={key.createdBy} needsReview={key.needsReview} />
							</TableCell>
							<TableCell className="whitespace-nowrap">{formatDate(key.createdAt)}</TableCell>
							<TableCell className="whitespace-nowrap">{formatDate(key.lastUsedAt, "Never")}</TableCell>
							<TableCell>
								{inactive ? (
									inactiveReason(key)
								) : (
									<span className="whitespace-nowrap">{formatDate(key.expiresAt, "Never")}</span>
								)}
							</TableCell>
							<TableCell className="text-right">{onRevoke && <RevokeButton onClick={() => onRevoke(key)} />}</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</Card>
	);
}

/** The issuer, or a visible flag for a key made before issuers were recorded. */
function CreatorCell({ createdBy, needsReview }: { createdBy: string | null; needsReview: boolean }) {
	if (createdBy) return <span className="block truncate">{createdBy}</span>;
	if (!needsReview) return <span className="text-muted-foreground">—</span>;
	return (
		<Badge variant="outline" className="border-amber-300 text-amber-800">
			{tl("Inconnu, à revoir", "Unknown, Review")}
		</Badge>
	);
}

/** Only the opening characters of a key are kept, so the cell says where the
 * rest went rather than leaving a bare stub. */
function KeyCell({ start }: { start: string | null }) {
	if (!start) return <span className="text-muted-foreground">—</span>;

	return (
		<Tooltip>
			<TooltipTrigger
				render={<code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground" />}
			>
				{start}…
			</TooltipTrigger>
			<TooltipContent className="max-w-xs">
				Une clé n’est plus visible après sa création. Créez-en une nouvelle si besoin.
			</TooltipContent>
		</Tooltip>
	);
}

/** A key narrowed to several brands names more of them than the column can
 * hold, so the ones it clips are a hover away rather than lost. */
function BrandsCell({ names }: { names: string[] | null }) {
	const { ref, truncated } = useIsTruncated<HTMLSpanElement>();
	const label = names ? names.join(", ") : "Toutes les marques";

	return (
		<Tooltip disabled={!truncated}>
			<TooltipTrigger render={<span ref={ref} className="block truncate" />}>{label}</TooltipTrigger>
			<TooltipContent className="max-w-xs">{label}</TooltipContent>
		</Tooltip>
	);
}

/** Icon-only: one row per key, and the action is rare enough that a column of
 * outlined buttons was louder than the keys themselves. */
function RevokeButton({ onClick }: { onClick: () => void }) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						type="button"
						variant="ghost"
						size="icon"
						className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
						onClick={onClick}
					>
						<IconX className="size-4" />
						<span className="sr-only">Révoquer</span>
					</Button>
				}
			/>
			<TooltipContent>Révoquer la clé</TooltipContent>
		</Tooltip>
	);
}

function EmptyKeys({
	canManage,
	readOnly,
	hasInactive,
	onCreate,
}: {
	canManage: boolean;
	readOnly: boolean;
	hasInactive: boolean;
	onCreate: () => void;
}) {
	const reason = readOnly
		? "Impossible de créer des clés en mode démo."
		: "Un administrateur de l’organisation peut en créer une.";

	return (
		<div className="flex flex-col items-center gap-3 rounded-md border border-dashed px-6 py-12 text-center">
			<span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
				<IconKey className="size-5" />
			</span>
			<div className="space-y-1">
				<p className="font-medium">{hasInactive ? "Aucune clé API active" : "Aucune clé API pour l’instant"}</p>
				<p className="max-w-sm text-sm text-muted-foreground">
					{canManage ? "Créez-en une pour appeler l’API REST ou connecter un client MCP." : reason}
				</p>
			</div>
			{canManage && (
				<Button type="button" onClick={onCreate}>
					<IconPlus className="size-4" />
					{hasInactive ? "Créer une clé" : "Créer votre première clé"}
				</Button>
			)}
		</div>
	);
}
