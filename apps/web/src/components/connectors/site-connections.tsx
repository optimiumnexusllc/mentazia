/**
 * "Connexions du site": pick the platform the site runs on, connect it with the
 * least permissions that work, see what it really allows (tested against the
 * platform), and replace or remove the credentials. Once connected, the kit's
 * "Apply" button offers the platform next to the other ways.
 */

import { IconPlugConnected, IconRefresh, IconWorldUpload } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Switch } from "@workspace/ui/components/switch";
import { useEffect, useId, useState } from "react";
import { ChoiceGroup } from "@/components/choice-group";
import { CodeBlock } from "@/components/code-block";
import { CopyField } from "@/components/copy-button";
import { formatWhen } from "@/components/search-engines/labels";
import {
	type ConnectorsView,
	connectConnectorFn,
	getConnectorsFn,
	publishWebflowFn,
	revokeConnectorFn,
	rotateConnectorFn,
	startShopifyOauthFn,
	testConnectorFn,
	updateConnectorSettingsFn,
} from "@/server/connectors-fn";
import {
	checkLabel,
	connectorActionLabel,
	FIELDS,
	type FieldSpec,
	GITHUB_PRESETS,
	HOW_TO,
	lastErrorText,
	PLATFORM_CAN,
	PLATFORM_NAMES,
	PLATFORMS,
	type Platform,
	REVOKE_WHERE,
	SHOPIFY_FIELDS,
	type ShopifyMode,
	statusText,
} from "./labels";

type Connector = ConnectorsView["connectors"][number];
type Message = { ok: boolean; text: string } | null;

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Runs one action at a time, shows its outcome, and refreshes the page's data after. */
function useAction(brandId: string) {
	const queryClient = useQueryClient();
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<Message>(null);
	const run = async (work: () => Promise<string | null>) => {
		setBusy(true);
		setMessage(null);
		try {
			const text = await work();
			if (text) setMessage({ ok: true, text });
		} catch (failure) {
			setMessage({ ok: false, text: errorText(failure) });
		} finally {
			setBusy(false);
			await queryClient.invalidateQueries({ queryKey: ["connectors", brandId] });
			await queryClient.invalidateQueries({ queryKey: ["apply-channels", brandId] });
		}
	};
	return { busy, message, run };
}

function Outcome({ message }: { message: Message }) {
	if (!message) return null;
	return (
		<p role="status" className={message.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
			{message.text}
		</p>
	);
}

function Field({
	spec,
	value,
	onChange,
	disabled,
}: {
	spec: FieldSpec;
	value: string;
	onChange: (value: string) => void;
	disabled?: boolean;
}) {
	const id = useId();
	return (
		<div className="space-y-1.5">
			<Label htmlFor={id}>{spec.label()}</Label>
			<Input
				id={id}
				type={spec.type}
				value={value}
				placeholder={spec.placeholder}
				autoComplete="off"
				spellCheck={false}
				disabled={disabled}
				onChange={(event) => onChange(event.target.value)}
			/>
			{spec.hint && <p className="text-xs text-muted-foreground">{spec.hint()}</p>}
		</div>
	);
}

function split(specs: readonly FieldSpec[], values: Record<string, string>) {
	const pick = (target: FieldSpec["target"]) =>
		Object.fromEntries(
			specs.filter((spec) => spec.target === target).map((spec) => [spec.key, values[spec.key]?.trim() ?? ""]),
		);
	return { settings: pick("settings"), credentials: pick("credentials") };
}

function SecretOnce({ secret }: { secret: string }) {
	return (
		<div className="space-y-2 rounded-md border p-3">
			<p className="text-sm">
				{tl(
					"Secret de signature : copiez-le maintenant dans votre point de réception, il ne sera plus affiché.",
					"Signing secret: copy it into your endpoint now, it will not be shown again.",
				)}
			</p>
			<CopyField value={secret} label={tl("Secret de signature", "Signing secret")} className="sm:max-w-xl" />
		</div>
	);
}

/** Where the credentials are sent: changed only together with them (left empty, it stays as is). */
const ENDPOINT_SETTINGS: ReadonlySet<string> = new Set(["shop", "adminUrl", "url"]);

function ConnectForm({ brandId, platform, rotate }: { brandId: string; platform: Platform; rotate?: boolean }) {
	const [mode, setMode] = useState<ShopifyMode>("client-credentials");
	const [values, setValues] = useState<Record<string, string>>({});
	const [secret, setSecret] = useState<string | null>(null);
	const { busy, message, run } = useAction(brandId);
	const all = platform === "shopify" ? SHOPIFY_FIELDS[mode] : FIELDS[platform];
	const specs = rotate ? all.filter((spec) => spec.target === "credentials" || ENDPOINT_SETTINGS.has(spec.key)) : all;
	const submit = () =>
		run(async () => {
			const { settings, credentials } = split(specs, values);
			const withKind = platform === "shopify" ? { ...credentials, kind: mode } : credentials;
			const moved = Object.fromEntries(Object.entries(settings).filter((entry) => entry[1] !== ""));
			const result = rotate
				? await rotateConnectorFn({ data: { brandId, platform, credentials: withKind, settings: moved } })
				: await connectConnectorFn({ data: { brandId, platform, settings, credentials: withKind } });
			setSecret(result.secret);
			setValues({});
			return rotate
				? tl("Nouveaux identifiants enregistrés.", "New credentials saved.")
				: tl("Connexion testée et enregistrée.", "Connection tested and saved.");
		});
	return (
		<form
			className="space-y-4"
			onSubmit={(event) => {
				event.preventDefault();
				void submit();
			}}
		>
			<p className="max-w-prose text-sm text-muted-foreground">{HOW_TO[platform]()}</p>
			{rotate && specs.some((spec) => ENDPOINT_SETTINGS.has(spec.key)) && (
				<p className="max-w-prose text-sm text-muted-foreground">
					{tl(
						"Laissez l’adresse vide pour garder l’actuelle ; une nouvelle adresse n’est acceptée qu’avec les identifiants saisis ici.",
						"Leave the address empty to keep the current one; a new address is accepted only with the credentials typed here.",
					)}
				</p>
			)}
			{platform === "shopify" && (
				<ChoiceGroup
					value={mode}
					onChange={setMode}
					label={tl("Type d’application", "App type")}
					options={[
						{ value: "client-credentials", label: tl("Application du Dev Dashboard", "Dev Dashboard App") },
						{ value: "token", label: tl("Jeton existant (shpat_)", "Existing Token (shpat_)") },
					]}
				/>
			)}
			<div className="grid gap-4 sm:grid-cols-2">
				{specs.map((spec) => (
					<Field
						key={spec.key}
						spec={spec}
						value={values[spec.key] ?? ""}
						disabled={busy}
						onChange={(value) => setValues((current) => ({ ...current, [spec.key]: value }))}
					/>
				))}
			</div>
			<Button type="submit" disabled={busy}>
				<IconPlugConnected aria-hidden />
				{rotate ? tl("Remplacer et tester", "Replace and Test") : tl("Connecter et tester", "Connect and Test")}
			</Button>
			<Outcome message={message} />
			{secret && <SecretOnce secret={secret} />}
		</form>
	);
}

function Checks({ connector }: { connector: Connector }) {
	const capabilities = connector.capabilities;
	if (!capabilities) return null;
	return (
		<div className="space-y-2">
			<p className="text-sm">
				<span className="font-medium">{capabilities.name || "—"}</span>
				{capabilities.url && (
					<a
						href={capabilities.url}
						target="_blank"
						rel="noopener noreferrer"
						className="ml-2 break-all underline underline-offset-4"
					>
						{capabilities.url}
					</a>
				)}
			</p>
			<ul className="max-w-xl" aria-label={tl("Permissions vérifiées", "Checked permissions")}>
				{capabilities.checks.map((check) => (
					<li key={check.key} className="flex justify-between gap-4 border-b py-1.5 text-sm last:border-0">
						<span>
							{checkLabel(check.key)}
							{check.detail && <span className="ml-1 text-xs text-muted-foreground">({check.detail})</span>}
						</span>
						<span className={check.ok ? "font-medium" : "font-medium text-destructive"}>
							{check.ok ? tl("Oui", "Yes") : tl("Non", "No")}
						</span>
					</li>
				))}
			</ul>
			{capabilities.scopes.length > 0 && (
				<p className="text-xs text-muted-foreground">
					{tl("Accès accordés : ", "Granted access: ")}
					{capabilities.scopes.join(", ")}
				</p>
			)}
		</div>
	);
}

function PublishSwitch({
	brandId,
	platform,
	connector,
}: {
	brandId: string;
	platform: Platform;
	connector: Connector;
}) {
	const id = useId();
	const { busy, message, run } = useAction(brandId);
	if (platform === "github") return null;
	const on = connector.settings.publishAllowed === true;
	const toggle = (checked: boolean) =>
		run(async () => {
			await updateConnectorSettingsFn({ data: { brandId, platform, settings: { publishAllowed: checked } } });
			return null;
		});
	return (
		<div className="space-y-1">
			<div className="flex items-center gap-2">
				<Switch id={id} checked={on} disabled={busy} onCheckedChange={toggle} />
				<Label htmlFor={id}>{tl("Autoriser la publication directe", "Allow Direct Publishing")}</Label>
			</div>
			<p className="max-w-prose text-xs text-muted-foreground">
				{on
					? tl(
							"Activé : un contenu peut être publié, toujours après la case « Je confirme la publication ».",
							"On: content can go live, always after ticking “I confirm publishing”.",
						)
					: tl("Désactivé : les contenus sont enregistrés en brouillon.", "Off: content is saved as a draft.")}
			</p>
			<Outcome message={message} />
		</div>
	);
}

function OptionChoice({
	brandId,
	platform,
	connector,
	option,
	setting,
	label,
}: {
	brandId: string;
	platform: Platform;
	connector: Connector;
	option: string;
	setting: string;
	label: string;
}) {
	const { busy, message, run } = useAction(brandId);
	const options = connector.capabilities?.options?.[option] ?? [];
	if (!options.length) return null;
	const current = String(connector.settings[setting] ?? "");
	return (
		<div className="space-y-2">
			<p className="text-sm font-medium">{label}</p>
			<ChoiceGroup
				value={current}
				disabled={busy}
				label={label}
				onChange={(value) =>
					run(async () => {
						await updateConnectorSettingsFn({ data: { brandId, platform, settings: { [setting]: value } } });
						return tl("Choix enregistré et testé.", "Choice saved and tested.");
					})
				}
				options={options.map((item) => ({ value: item.id, label: item.name || item.id }))}
			/>
			<Outcome message={message} />
		</div>
	);
}

const FOLDER_FIELDS = [
	{ key: "contentDir", label: () => tl("Dossier des pages", "Pages Folder") },
	{
		key: "publicDir",
		label: () => tl("Dossier public (llms.txt, robots.txt)", "Public Folder (llms.txt, robots.txt)"),
	},
	{ key: "dataDir", label: () => tl("Dossier des données", "Data Folder") },
	{ key: "baseBranch", label: () => tl("Branche de base (vide : par défaut)", "Base Branch (Empty: Default)") },
] as const;

function GitHubFolders({ brandId, connector }: { brandId: string; connector: Connector }) {
	const [values, setValues] = useState<Record<string, string>>(() =>
		Object.fromEntries(FOLDER_FIELDS.map((field) => [field.key, String(connector.settings[field.key] ?? "")])),
	);
	const [format, setFormat] = useState(String(connector.settings.format ?? "md"));
	const { busy, message, run } = useAction(brandId);
	const preset = (name: keyof typeof GITHUB_PRESETS) => {
		const { label: _label, format: nextFormat, ...folders } = GITHUB_PRESETS[name];
		setValues((current) => ({ ...current, ...folders }));
		setFormat(nextFormat);
	};
	const save = () =>
		run(async () => {
			const settings = Object.fromEntries(
				Object.entries(values).filter(([key, value]) => key !== "baseBranch" || value),
			);
			await updateConnectorSettingsFn({ data: { brandId, platform: "github", settings: { ...settings, format } } });
			return tl("Dossiers enregistrés.", "Folders saved.");
		});
	return (
		<div className="space-y-3">
			<p className="text-sm font-medium">{tl("Où écrire dans le dépôt", "Where to Write in the Repository")}</p>
			<div className="flex flex-wrap gap-2">
				{(Object.keys(GITHUB_PRESETS) as (keyof typeof GITHUB_PRESETS)[]).map((name) => (
					<Button key={name} type="button" size="sm" variant="outline" onClick={() => preset(name)}>
						{GITHUB_PRESETS[name].label}
					</Button>
				))}
			</div>
			<div className="grid gap-3 sm:grid-cols-2">
				{FOLDER_FIELDS.map((field) => (
					<Field
						key={field.key}
						spec={{ key: field.key, target: "settings", label: field.label, type: "text" }}
						value={values[field.key] ?? ""}
						disabled={busy}
						onChange={(value) => setValues((current) => ({ ...current, [field.key]: value }))}
					/>
				))}
			</div>
			<ChoiceGroup
				value={format}
				onChange={setFormat}
				label={tl("Format des pages", "Page format")}
				options={[
					{ value: "md", label: "Markdown (.md)" },
					{ value: "mdx", label: "MDX (.mdx)" },
				]}
			/>
			<Button type="button" size="sm" disabled={busy} onClick={save}>
				{tl("Enregistrer les dossiers", "Save the Folders")}
			</Button>
			<Outcome message={message} />
		</div>
	);
}

function ShopifyExtras({ brandId, data, returnPath }: { brandId: string; data: ConnectorsView; returnPath: string }) {
	const [shop, setShop] = useState("");
	const id = useId();
	const { busy, message, run } = useAction(brandId);
	const install = () =>
		run(async () => {
			const { url } = await startShopifyOauthFn({ data: { brandId, shop, returnPath } });
			window.location.assign(url);
			return null;
		});
	return (
		<div className="space-y-5">
			{data.shopifyOauth && data.canManage && (
				<div className="space-y-2 rounded-md border p-3">
					<p className="text-sm font-medium">{tl("Connexion en un clic", "One-Click Connection")}</p>
					<p className="text-sm text-muted-foreground">
						{tl(
							"Installez l’application Mentazia sur votre boutique : Shopify vous montre les accès demandés avant d’accepter.",
							"Install the Mentazia app on your store: Shopify shows you the access it asks for before you accept.",
						)}
					</p>
					<div className="flex flex-wrap items-end gap-2">
						<div className="space-y-1.5">
							<Label htmlFor={id}>{tl("Boutique", "Store")}</Label>
							<Input
								id={id}
								value={shop}
								placeholder="ma-boutique.myshopify.com"
								onChange={(event) => setShop(event.target.value)}
							/>
						</div>
						<Button type="button" disabled={busy || !shop.trim() || !data.verified} onClick={install}>
							{tl("Installer sur Shopify", "Install on Shopify")}
						</Button>
					</div>
					<Outcome message={message} />
				</div>
			)}
			<div className="space-y-2">
				<p className="text-sm font-medium">
					{tl(
						"Extrait Liquid pour les données structurées (une seule fois)",
						"Liquid Snippet for Structured Data (One Time)",
					)}
				</p>
				<p className="max-w-prose text-sm text-muted-foreground">
					{tl(
						"Boutique en ligne → Thèmes → Modifier le code → layout/theme.liquid : collez-le juste avant </head>. Les données structurées appliquées par Mentazia s’affichent alors en HTML statique, lisible par tous les robots, y compris ceux des IA.",
						"Online Store → Themes → Edit code → layout/theme.liquid: paste it just before </head>. Structured data applied by Mentazia then shows as static HTML that every crawler reads, AI ones included.",
					)}
				</p>
				<CodeBlock code={data.liquidSnippet} />
			</div>
		</div>
	);
}

function ConnectedActions({
	brandId,
	platform,
	connector,
}: {
	brandId: string;
	platform: Platform;
	connector: Connector;
}) {
	const [rotating, setRotating] = useState(false);
	const [secret, setSecret] = useState<string | null>(null);
	const { busy, message, run } = useAction(brandId);
	const test = () =>
		run(async () => {
			const result = await testConnectorFn({ data: { brandId, platform } });
			const undone = result.undoneOnSite
				? tl(
						` ${result.undoneOnSite} modification(s) retirée(s) sur le site, notée(s) comme annulée(s).`,
						` ${result.undoneOnSite} change(s) removed on the site, marked as undone.`,
					)
				: "";
			return `${tl("Test terminé.", "Test done.")}${undone}`;
		});
	const newSecret = () =>
		run(async () => {
			if (
				!window.confirm(
					tl(
						"Créer un nouveau secret ? L’ancien cesse de fonctionner tout de suite.",
						"Create a new secret? The old one stops working at once.",
					),
				)
			)
				return null;
			setSecret((await rotateConnectorFn({ data: { brandId, platform, credentials: {} } })).secret);
			return null;
		});
	const revoke = () =>
		run(async () => {
			const question = `${tl("Déconnecter ? Les modifications déjà appliquées restent sur le site.", "Disconnect? Changes already applied stay on the site.")} ${REVOKE_WHERE[platform]()}`;
			if (!window.confirm(question)) return null;
			await revokeConnectorFn({ data: { brandId, platform } });
			return `${tl("Déconnecté.", "Disconnected.")} ${REVOKE_WHERE[platform]()}`;
		});
	const publish = () =>
		run(async () => {
			if (
				!window.confirm(
					tl(
						"Publier le site Webflow maintenant ? Toutes les modifications en attente dans Webflow seront mises en ligne, pas seulement celles de Mentazia.",
						"Publish the Webflow site now? Every pending change in Webflow goes live, not only Mentazia’s.",
					),
				)
			)
				return null;
			await publishWebflowFn({ data: { brandId, confirm: true } });
			return tl("Site publié.", "Site published.");
		});
	return (
		<div className="space-y-3">
			<div className="flex flex-wrap gap-2">
				<Button type="button" disabled={busy} onClick={test}>
					<IconRefresh aria-hidden />
					{tl("Tester la connexion", "Test the Connection")}
				</Button>
				{platform === "webhook" ? (
					<Button type="button" variant="outline" disabled={busy} onClick={newSecret}>
						{tl("Nouveau secret", "New Secret")}
					</Button>
				) : (
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						aria-expanded={rotating}
						onClick={() => setRotating(!rotating)}
					>
						{tl("Remplacer les identifiants", "Replace the Credentials")}
					</Button>
				)}
				{platform === "webflow" && connector.status === "connected" && (
					<Button type="button" variant="outline" disabled={busy} onClick={publish}>
						<IconWorldUpload aria-hidden />
						{tl("Publier le site", "Publish the Site")}
					</Button>
				)}
				<Button type="button" variant="ghost" disabled={busy} onClick={revoke}>
					{tl("Déconnecter", "Disconnect")}
				</Button>
			</div>
			<Outcome message={message} />
			{secret && <SecretOnce secret={secret} />}
			{rotating && <ConnectForm brandId={brandId} platform={platform} rotate />}
		</div>
	);
}

function ConnectedPanel({
	brandId,
	platform,
	connector,
	data,
}: {
	brandId: string;
	platform: Platform;
	connector: Connector;
	data: ConnectorsView;
}) {
	const error = lastErrorText(connector.lastError);
	return (
		<div className="space-y-5">
			<p role="status" className="text-sm">
				<span className="font-medium">{statusText(connector.status)}</span>
				{error && <span className="text-destructive"> — {error}</span>}
				<span className="ml-2 text-xs text-muted-foreground">
					{tl("Identifiants : ", "Credentials: ")}
					{connector.hint} · {tl("dernier test ", "last test ")}
					{formatWhen(connector.checkedAt)}
				</span>
			</p>
			<Checks connector={connector} />
			{data.canManage && (
				<>
					<PublishSwitch brandId={brandId} platform={platform} connector={connector} />
					{platform === "webflow" && (
						<OptionChoice
							brandId={brandId}
							platform={platform}
							connector={connector}
							option="collections"
							setting="collectionId"
							label={tl("Collection pour les nouvelles pages et FAQ", "Collection for New Pages and FAQs")}
						/>
					)}
					{platform === "shopify" && (
						<OptionChoice
							brandId={brandId}
							platform={platform}
							connector={connector}
							option="blogs"
							setting="blogId"
							label={tl("Blog des nouveaux articles", "Blog for New Articles")}
						/>
					)}
					{platform === "github" && <GitHubFolders brandId={brandId} connector={connector} />}
					<ConnectedActions brandId={brandId} platform={platform} connector={connector} />
				</>
			)}
		</div>
	);
}

function PlatformPanel({
	brandId,
	platform,
	data,
	returnPath,
}: {
	brandId: string;
	platform: Platform;
	data: ConnectorsView;
	returnPath: string;
}) {
	const connector = data.connectors.find((item) => item.platform === platform);
	return (
		<div className="space-y-5">
			<div>
				<p className="text-sm font-medium">{tl("Ce que Mentazia peut appliquer", "What Mentazia Can Apply")}</p>
				<ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-muted-foreground">
					{PLATFORM_CAN[platform]().map((line) => (
						<li key={line}>{line}</li>
					))}
				</ul>
			</div>
			{connector && <ConnectedPanel brandId={brandId} platform={platform} connector={connector} data={data} />}
			{!connector && data.canManage && <ConnectForm key={platform} brandId={brandId} platform={platform} />}
			{!connector && !data.canManage && (
				<p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
					{tl(
						"Seul un administrateur de l’organisation peut connecter une plateforme.",
						"Only an organization admin can connect a platform.",
					)}
				</p>
			)}
			{platform === "shopify" && <ShopifyExtras brandId={brandId} data={data} returnPath={returnPath} />}
		</div>
	);
}

function History({ data }: { data: ConnectorsView }) {
	if (!data.history.length) return null;
	return (
		<details className="text-sm">
			<summary className="cursor-pointer font-medium">{tl("Journal des connexions", "Connection Log")}</summary>
			<ul className="mt-2 space-y-1">
				{data.history.map((event) => (
					<li key={event.id} className="flex flex-wrap gap-x-3 text-muted-foreground">
						<span>{formatWhen(event.createdAt)}</span>
						<span className="text-foreground">{PLATFORM_NAMES[event.platform as Platform]?.() ?? event.platform}</span>
						<span>{connectorActionLabel(event.action)}</span>
						<span className={event.outcome === "ok" ? "" : "text-destructive"}>
							{event.outcome === "ok" ? tl("réussi", "done") : tl("échec", "failed")}
						</span>
						{event.detail && <span>({lastErrorText(event.detail)})</span>}
					</li>
				))}
			</ul>
		</details>
	);
}

/** Says how the Shopify install ended, from the query the callback sends back. */
function useOauthResult(): Message {
	const [message, setMessage] = useState<Message>(null);
	useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		if (params.get("connector") !== "shopify") return;
		const ok = params.get("result") === "ok";
		setMessage({
			ok,
			text: ok
				? tl("Boutique Shopify connectée.", "Shopify store connected.")
				: tl(
						`La connexion Shopify n’a pas abouti (${params.get("result")}).`,
						`The Shopify connection did not complete (${params.get("result")}).`,
					),
		});
	}, []);
	return message;
}

export function SiteConnections({ brandId, returnPath }: { brandId: string; returnPath: string }) {
	const [platform, setPlatform] = useState<Platform>("shopify");
	const oauth = useOauthResult();
	const { data, isPending, error } = useQuery({
		queryKey: ["connectors", brandId],
		queryFn: () => getConnectorsFn({ data: { brandId } }),
	});
	const stateOf = (name: Platform) => data?.connectors.find((item) => item.platform === name)?.status ?? null;
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Connexions du site", "Site Connections")}</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						"Votre site n’est pas sous WordPress ? Connectez sa plateforme : Mentazia y applique le Kit GEO avec le même aperçu avant/après, la même vérification et la même annulation.",
						"Your site does not run on WordPress? Connect its platform: Mentazia applies the GEO kit there with the same before/after preview, check and undo.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				<Outcome message={oauth} />
				{isPending && <Skeleton className="h-40 w-full" />}
				{error && <p className="text-sm text-destructive">{error.message}</p>}
				{data && !data.verified && (
					<p className="rounded-lg border p-3 text-sm">
						{tl(
							"Vérifiez d’abord que le site vous appartient : aucune connexion n’est possible avant.",
							"First verify that you own the site: no connection is possible before that.",
						)}
					</p>
				)}
				{data && (
					<>
						<ChoiceGroup
							value={platform}
							onChange={setPlatform}
							label={tl("Plateforme du site", "Site platform")}
							options={PLATFORMS.map((name) => ({
								value: name,
								label: stateOf(name)
									? `${PLATFORM_NAMES[name]()} · ${statusText(stateOf(name))}`
									: PLATFORM_NAMES[name](),
							}))}
						/>
						<PlatformPanel brandId={brandId} platform={platform} data={data} returnPath={returnPath} />
						<History data={data} />
					</>
				)}
			</CardContent>
		</Card>
	);
}
