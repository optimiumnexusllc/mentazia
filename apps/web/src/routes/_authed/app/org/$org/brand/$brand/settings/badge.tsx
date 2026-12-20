import { IconCheck, IconCopy, IconRefresh } from "@tabler/icons-react";
import { createFileRoute } from "@tanstack/react-router";
import { BRAND } from "@workspace/config/brand";
import { getLocale, tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Label } from "@workspace/ui/components/label";
import { Switch } from "@workspace/ui/components/switch";
import { useEffect, useState } from "react";
import { BadgeQrCard } from "@/components/badge/qr-card";
import { useBrandId } from "@/hooks/use-brand-id";
import { pageHead } from "@/lib/route-head";
import {
	type BadgeSettingsView,
	getBadgeSettingsFn,
	refreshBadgeFn,
	rotateBadgeTokenFn,
	setBadgeEnabledFn,
} from "@/server/badge-fn";

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand/settings/badge")({
	staticData: { crumb: "Badge GEO" },
	loader: ({ context }) => getBadgeSettingsFn({ data: { brandId: context.brandId } }),
	head: pageHead({ title: "Badge GEO", description: "Affichez votre score GEO vérifié sur votre site." }),
	component: BadgeSettingsPage,
});

function CopyBlock({ label, value }: { label: string; value: string }) {
	const [copied, setCopied] = useState(false);
	return (
		<div className="space-y-1.5">
			<div className="flex items-center justify-between">
				<p className="text-sm font-medium">{label}</p>
				<Button
					type="button"
					variant="ghost"
					size="sm"
					onClick={async () => {
						await navigator.clipboard.writeText(value);
						setCopied(true);
						setTimeout(() => setCopied(false), 1500);
					}}
				>
					{copied ? <IconCheck className="size-4" /> : <IconCopy className="size-4" />}
					{copied ? "Copié" : "Copier"}
				</Button>
			</div>
			<pre className="overflow-x-auto rounded-md bg-muted p-3 text-xs">
				<code>{value}</code>
			</pre>
		</div>
	);
}

type Busy = null | "toggle" | "refresh" | "rotate";

function BadgeSettingsPage() {
	const brandId = useBrandId();
	const [settings, setSettings] = useState<BadgeSettingsView>(Route.useLoaderData());
	const [busy, setBusy] = useState<Busy>(null);
	const [error, setError] = useState<string | null>(null);

	async function run(kind: "toggle" | "refresh" | "rotate", action: () => Promise<BadgeSettingsView>) {
		setBusy(kind);
		setError(null);
		try {
			setSettings(await action());
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(null);
		}
	}

	return (
		<div className="max-w-3xl space-y-6">
			<div>
				<h1 className="text-3xl font-bold">Badge GEO</h1>
				<p className="mt-1 text-muted-foreground">
					Affichez sur votre site un score de visibilité IA vérifié : un signal de confiance pour vos visiteurs, mis à
					jour chaque jour.
				</p>
			</div>

			<Card>
				<CardHeader>
					<CardTitle>Publication</CardTitle>
					<CardDescription>
						Le badge est désactivé par défaut. Une fois activé, toute personne qui a le lien peut voir le score et la
						page de vérification (nom de la marque, visibilité IA sur 30 jours et score technique).
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="flex items-center justify-between gap-4">
						<Label htmlFor="badge-enabled">Badge public activé</Label>
						<Switch
							id="badge-enabled"
							checked={settings.enabled}
							disabled={busy !== null || !settings.canManage}
							onCheckedChange={(enabled) => run("toggle", () => setBadgeEnabledFn({ data: { brandId, enabled } }))}
						/>
					</div>
					{!settings.canManage && (
						<p className="text-sm text-muted-foreground">
							{tl(
								"Seul un administrateur de l’organisation peut publier le badge ou changer son lien.",
								"Only an organization admin can publish the badge or change its link.",
							)}
						</p>
					)}
					{busy === "toggle" && <p className="text-sm text-muted-foreground">Calcul du score en cours…</p>}
					{error && <p className="text-sm text-destructive">{error}</p>}
				</CardContent>
			</Card>

			{settings.enabled && <BadgeQrCard settings={settings} />}

			{settings.enabled && (
				<BadgeEmbed
					settings={settings}
					busy={busy}
					onRefresh={() => run("refresh", () => refreshBadgeFn({ data: { brandId } }))}
					onRotate={() => run("rotate", () => rotateBadgeTokenFn({ data: { brandId } }))}
				/>
			)}
		</div>
	);
}

function BadgeEmbed({
	settings,
	busy,
	onRefresh,
	onRotate,
}: {
	settings: BadgeSettingsView;
	busy: Busy;
	onRefresh: () => void;
	onRotate: () => void;
}) {
	const [theme, setTheme] = useState<"light" | "dark">("light");
	const [origin, setOrigin] = useState<string>(BRAND.appUrl);
	useEffect(() => setOrigin(window.location.origin), []);
	const lang = getLocale();
	const query = `${theme === "dark" ? "theme=dark&" : ""}lang=${lang}`;
	const imageUrl = `${origin}/api/badge/${settings.token}.svg?${query}`;
	const pageUrl = `${origin}/badge/${settings.token}`;
	const alt = tl("Score GEO vérifié par Mentazia", "GEO score verified by Mentazia");
	const html = `<a href="${pageUrl}" target="_blank" rel="noopener"><img src="${imageUrl}" alt="${alt}" width="264" height="56" loading="lazy"></a>`;
	const markdown = `[![${alt}](${imageUrl})](${pageUrl})`;
	const computed = settings.computedAt
		? `${new Intl.DateTimeFormat(lang === "en" ? "en-US" : "fr-FR", {
				dateStyle: "medium",
				timeStyle: "short",
				timeZone: "UTC",
			}).format(new Date(settings.computedAt))} UTC`
		: null;

	return (
		<Card>
			<CardHeader>
				<CardTitle>Votre badge</CardTitle>
				<CardDescription>
					{tl(
						`Score ${settings.score ?? "—"}/100 · visibilité IA ${settings.visibilityPct ?? "—"} % · audit ${settings.auditScore ?? "—"}/100`,
						`Score ${settings.score ?? "—"}/100 · AI visibility ${settings.visibilityPct ?? "—"}% · audit ${settings.auditScore ?? "—"}/100`,
					)}
					{computed && ` · ${tl(`calculé le ${computed}`, `computed ${computed}`)}`}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				<div className="flex flex-wrap items-center gap-6">
					<div className={theme === "dark" ? "rounded-lg bg-zinc-900 p-4" : "rounded-lg border p-4"}>
						<img
							key={`${imageUrl}-${settings.computedAt}`}
							src={`${imageUrl}&v=${settings.computedAt ?? ""}`}
							alt={alt}
							width={264}
							height={56}
						/>
					</div>
					<div className="flex flex-col gap-2">
						<div className="inline-flex rounded-md border p-0.5 text-sm">
							{(["light", "dark"] as const).map((value) => (
								<button
									key={value}
									type="button"
									onClick={() => setTheme(value)}
									aria-pressed={theme === value}
									className={`cursor-pointer rounded px-3 py-1 ${theme === value ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
								>
									{value === "light" ? "Clair" : "Sombre"}
								</button>
							))}
						</div>
						<Button variant="outline" size="sm" disabled={busy !== null} onClick={onRefresh}>
							<IconRefresh className={busy === "refresh" ? "size-4 animate-spin" : "size-4"} />
							Recalculer maintenant
						</Button>
					</div>
				</div>
				<CopyBlock label="Code HTML (site web, WordPress, Webflow…)" value={html} />
				<CopyBlock label="Markdown (GitHub, Notion…)" value={markdown} />
				<div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
					<a href={pageUrl} target="_blank" rel="noreferrer" className="text-sm text-primary hover:underline">
						Voir la page de vérification
					</a>
					<Button variant="ghost" size="sm" disabled={busy !== null || !settings.canManage} onClick={onRotate}>
						Générer un nouveau lien (désactive l’ancien code)
					</Button>
				</div>
			</CardContent>
		</Card>
	);
}
