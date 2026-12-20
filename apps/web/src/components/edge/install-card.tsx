/**
 * Setting up Mentazia Edge: the site token, the platform and the interceptor to
 * paste, the installation test and the interceptor's last signal.
 */

import { IconCircleCheck, IconKey, IconPlayerPause, IconPlayerPlay, IconPlugConnected } from "@tabler/icons-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { tl } from "@workspace/i18n";
import type { EdgeInstallTest, EdgePlatform } from "@workspace/lib/db/schema-edge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Switch } from "@workspace/ui/components/switch";
import { useId, useState } from "react";
import { CodeBlock } from "@/components/code-block";
import { CopyField } from "@/components/copy-button";
import { formatWhen } from "@/components/search-engines/labels";
import {
	type EdgeOverview,
	getInterceptorFn,
	revealEdgeTokenFn,
	rotateEdgeTokenFn,
	setUpEdgeFn,
	testEdgeInstallationFn,
	updateEdgeSettingsFn,
} from "@/server/edge-fn";
import { edgeStateLabel, platformHelp, platformLabel } from "./labels";

const PLATFORMS: readonly EdgePlatform[] = ["cloudflare", "vercel", "netlify", "fastly", "nginx", "caddy", "apache"];

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

const TEST_LABELS: Readonly<Record<EdgeInstallTest["status"], () => string>> = {
	ok: () => tl("Tout fonctionne", "Everything works"),
	partial: () => tl("Installé en partie", "Partly installed"),
	missing: () => tl("Intercepteur introuvable", "Interceptor not found"),
	unreachable: () => tl("Site injoignable", "Site unreachable"),
};

export function InstallTestResult({ test }: { test: EdgeInstallTest }) {
	const good = test.status === "ok";
	return (
		<div role="status" className="space-y-2 rounded-md border p-3 text-sm">
			<p className={good ? "flex items-center gap-2 font-medium text-emerald-700" : "font-medium text-destructive"}>
				{good && <IconCircleCheck className="size-4" aria-hidden />}
				{TEST_LABELS[test.status]()}
			</p>
			<p className="break-all text-xs text-muted-foreground">
				{test.url} · {formatWhen(test.checkedAt)}
			</p>
			<ul className="space-y-1">
				{test.checks.map((check) => (
					<li key={check.label}>
						<span className="font-medium">{check.ok ? tl("OK", "OK") : tl("Non", "No")}</span>
						{" — "}
						{check.label}
						{check.detail ? <span className="text-muted-foreground"> ({check.detail})</span> : null}
					</li>
				))}
			</ul>
		</div>
	);
}

function InterceptorCode({ brandId, platform }: { brandId: string; platform: EdgePlatform }) {
	const { data, isPending, error } = useQuery({
		queryKey: ["edge-interceptor", brandId, platform],
		queryFn: () => getInterceptorFn({ data: { brandId, platform } }),
	});
	if (isPending) return <Skeleton className="h-40 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	return (
		<div className="space-y-4">
			{data.map((file) => (
				<section key={file.name} aria-label={file.name} className="space-y-1">
					<h4 className="font-mono text-xs font-medium">{file.name}</h4>
					<CodeBlock code={file.content} />
				</section>
			))}
		</div>
	);
}

function Heartbeat({ overview }: { overview: EdgeOverview }) {
	const site = overview.site;
	if (!site) return null;
	return (
		<dl className="grid max-w-xl grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
			<dt className="text-muted-foreground">{tl("Dernier signal de l’intercepteur", "Interceptor’s last signal")}</dt>
			<dd>{site.heartbeatAt ? formatWhen(site.heartbeatAt) : tl("aucun", "none")}</dd>
			<dt className="text-muted-foreground">{tl("Version", "Version")}</dt>
			<dd>{site.heartbeatVersion ? `${site.heartbeatVersion} (${site.heartbeatPlatform ?? "—"})` : "—"}</dd>
			<dt className="text-muted-foreground">{tl("Dernière synchronisation", "Last sync")}</dt>
			<dd>{formatWhen(site.heartbeatSyncedAt)}</dd>
		</dl>
	);
}

function TokenRow({
	brandId,
	overview,
	onChanged,
}: {
	brandId: string;
	overview: EdgeOverview;
	onChanged: () => void;
}) {
	const [token, setToken] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const run = async (work: () => Promise<string | null>) => {
		setBusy(true);
		setError(null);
		try {
			setToken(await work());
			onChanged();
		} catch (failure) {
			setError(errorText(failure));
		} finally {
			setBusy(false);
		}
	};
	const reveal = () => run(async () => (await revealEdgeTokenFn({ data: { brandId } })).token);
	const rotate = () =>
		run(async () => {
			const sure = window.confirm(
				tl(
					"Un nouveau jeton remplace l’ancien, qui cesse de fonctionner tout de suite : l’intercepteur laissera tout passer tant que vous n’y aurez pas collé le nouveau. Continuer ?",
					"A new token replaces the old one, which stops working at once: the interceptor lets everything through until you paste the new one. Continue?",
				),
			);
			return sure ? (await rotateEdgeTokenFn({ data: { brandId } })).token : null;
		});
	return (
		<div className="space-y-2">
			<p className="text-sm">
				{tl("Jeton du site : ", "Site token: ")}
				<span className="font-mono">{overview.site?.tokenHint}</span>
			</p>
			{token && (
				<CopyField
					value={token}
					label={tl("Jeton du site (MENTAZIA_EDGE_TOKEN)", "Site token (MENTAZIA_EDGE_TOKEN)")}
					className="sm:max-w-xl"
				/>
			)}
			{overview.canManage && (
				<div className="flex flex-wrap gap-2">
					<Button variant="outline" size="sm" disabled={busy} onClick={reveal}>
						<IconKey aria-hidden />
						{tl("Afficher le jeton", "Show the Token")}
					</Button>
					<Button variant="ghost" size="sm" disabled={busy} onClick={rotate}>
						{tl("Remplacer le jeton", "Replace the Token")}
					</Button>
				</div>
			)}
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
		</div>
	);
}

function Settings({
	brandId,
	overview,
	onChanged,
}: {
	brandId: string;
	overview: EdgeOverview;
	onChanged: () => void;
}) {
	const markdownId = useId();
	const [error, setError] = useState<string | null>(null);
	const site = overview.site;
	if (!site || !overview.canManage) return null;
	const save = async (values: { active?: boolean; markdownEnabled?: boolean }) => {
		setError(null);
		try {
			await updateEdgeSettingsFn({ data: { brandId, ...values } });
			onChanged();
		} catch (failure) {
			setError(errorText(failure));
		}
	};
	return (
		<div className="space-y-3">
			<div className="flex items-center gap-2">
				<Switch
					id={markdownId}
					checked={site.markdownEnabled}
					onCheckedChange={(value) => save({ markdownEnabled: value })}
				/>
				<Label htmlFor={markdownId} className="text-sm font-normal">
					{tl(
						"Servir la version IA validée aux robots IA et aux adresses .md",
						"Serve the approved AI version to AI crawlers and on .md addresses",
					)}
				</Label>
			</div>
			<Button variant="outline" size="sm" onClick={() => save({ active: !site.active })}>
				{site.active ? <IconPlayerPause aria-hidden /> : <IconPlayerPlay aria-hidden />}
				{site.active
					? tl("Mettre en pause (tout laisser passer)", "Pause (Let Everything Through)")
					: tl("Reprendre", "Resume")}
			</Button>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
		</div>
	);
}

export function EdgeInstallCard({ brandId, overview }: { brandId: string; overview: EdgeOverview }) {
	const queryClient = useQueryClient();
	const [platform, setPlatform] = useState<EdgePlatform>(overview.site?.platform ?? "cloudflare");
	const [newToken, setNewToken] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState<string | null>(null);
	const [test, setTest] = useState<EdgeInstallTest | null>(overview.site?.lastTest ?? null);
	const platformId = useId();
	const refresh = () => {
		void queryClient.invalidateQueries({ queryKey: ["edge-overview", brandId] });
		void queryClient.invalidateQueries({ queryKey: ["edge-interceptor", brandId] });
	};

	const setUp = async () => {
		setBusy(true);
		setMessage(null);
		try {
			const result = await setUpEdgeFn({ data: { brandId } });
			await updateEdgeSettingsFn({ data: { brandId, platform } });
			setNewToken(result.token);
			refresh();
		} catch (failure) {
			setMessage(errorText(failure));
		} finally {
			setBusy(false);
		}
	};

	const choose = async (next: EdgePlatform) => {
		setPlatform(next);
		if (overview.site && overview.canManage) {
			setMessage(null);
			try {
				await updateEdgeSettingsFn({ data: { brandId, platform: next } });
			} catch (failure) {
				setMessage(errorText(failure));
			}
			refresh();
		}
	};

	const runTest = async () => {
		setBusy(true);
		setMessage(null);
		try {
			setTest(await testEdgeInstallationFn({ data: { brandId } }));
			refresh();
		} catch (failure) {
			setMessage(errorText(failure));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Installation", "Installation")}</CardTitle>
				<CardDescription className="max-w-3xl">
					{tl(
						"Un intercepteur placé devant votre site (CDN ou serveur web) sert aux IA la version que vous avez validée et applique les éléments du Kit GEO, quel que soit votre CMS. Si Mentazia est lent ou indisponible, votre site sert sa page normale : vos visiteurs ne voient aucune différence.",
						"An interceptor in front of your site (CDN or web server) serves AI the version you approved and applies Kit GEO items, whatever your CMS. If Mentazia is slow or unavailable, your site serves its normal page: your visitors notice nothing.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				<p role="status" className="text-sm font-medium">
					{edgeStateLabel(overview.channel.state)}
				</p>
				{!overview.verified && (
					<p className="rounded-lg border p-3 text-sm">
						{tl(
							"Vérifiez d’abord que le site vous appartient (Référencement → Connexions) : l’intercepteur n’agit que sur le domaine vérifié.",
							"First verify that you own the site (Search engines → Connections): the interceptor acts only on the verified domain.",
						)}
					</p>
				)}
				<div className="space-y-2">
					<Label htmlFor={platformId}>{tl("Votre plateforme", "Your Platform")}</Label>
					<select
						id={platformId}
						className="block h-9 w-full max-w-xs rounded-md border bg-background px-2 text-sm"
						value={platform}
						onChange={(event) => void choose(event.target.value as EdgePlatform)}
					>
						{PLATFORMS.map((value) => (
							<option key={value} value={value}>
								{platformLabel(value)}
							</option>
						))}
					</select>
					<p className="max-w-3xl text-sm text-muted-foreground">{platformHelp(platform)}</p>
				</div>
				{!overview.site && overview.canManage && (
					<Button disabled={busy} onClick={setUp}>
						{tl("Configurer Mentazia Edge", "Set Up Mentazia Edge")}
					</Button>
				)}
				{!overview.site && !overview.canManage && (
					<p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
						{tl(
							"Seul un administrateur de l’organisation peut configurer Mentazia Edge.",
							"Only an organization admin can set up Mentazia Edge.",
						)}
					</p>
				)}
				{overview.site && (
					<>
						{newToken && (
							<div className="space-y-2 rounded-md border p-3">
								<p className="text-sm">
									{tl(
										"Votre jeton de site : gardez-le secret, il se colle dans l’intercepteur (variable MENTAZIA_EDGE_TOKEN). Un administrateur peut l’afficher à nouveau.",
										"Your site token: keep it secret; it goes into the interceptor (MENTAZIA_EDGE_TOKEN variable). An admin can show it again.",
									)}
								</p>
								<CopyField value={newToken} label={tl("Jeton du site", "Site token")} className="sm:max-w-xl" />
							</div>
						)}
						<TokenRow brandId={brandId} overview={overview} onChanged={refresh} />
						<InterceptorCode brandId={brandId} platform={platform} />
						<div className="space-y-3">
							<Button disabled={busy} onClick={runTest}>
								<IconPlugConnected aria-hidden />
								{tl("Tester mon installation", "Test My Installation")}
							</Button>
							<p className="text-xs text-muted-foreground">
								{tl(
									"Mentazia appelle votre site comme un visiteur, puis comme un robot IA (GPTBot) qui demande du Markdown, et dit ce qui fonctionne.",
									"Mentazia calls your site as a visitor, then as an AI crawler (GPTBot) asking for Markdown, and says what works.",
								)}
							</p>
							{test && <InstallTestResult test={test} />}
						</div>
						<Heartbeat overview={overview} />
						<Settings brandId={brandId} overview={overview} onChanged={refresh} />
					</>
				)}
				{message && (
					<p role="alert" className="text-sm text-destructive">
						{message}
					</p>
				)}
			</CardContent>
		</Card>
	);
}
