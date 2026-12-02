/**
 * Google Search Console and Bing Webmaster Tools: how to link them, then what
 * they report (clicks, impressions, average positions, index status of the key
 * pages, inbound links).
 */

import { IconBrandBing, IconBrandGoogle, IconRefresh } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { cn } from "@workspace/ui/lib/utils";
import { type ReactNode, useState } from "react";
import { CopyField } from "@/components/copy-button";
import {
	connectBingFn,
	connectGoogleFn,
	disconnectSearchEngineFn,
	type SearchEnginesView,
	syncBingFn,
	syncGoogleFn,
} from "@/server/search-engines-fn";
import { bingMessage, formatNumber, formatPercent, formatWhen, googleMessage, verdictLabel } from "./labels";

type Notice = { ok: boolean; text: string } | null;

function useAction(onChanged: () => Promise<void>, explain: (code: string | null) => string) {
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const act = async (work: () => Promise<{ ok?: boolean; code?: string } | unknown>) => {
		setBusy(true);
		setNotice(null);
		try {
			const result = (await work()) as { ok?: boolean; code?: string } | undefined;
			if (result && result.ok === false) setNotice({ ok: false, text: explain(result.code ?? null) });
			else setNotice({ ok: true, text: tl("Données à jour.", "Data up to date.") });
			await onChanged();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	return { busy, notice, act };
}

function NoticeLine({ notice }: { notice: Notice }) {
	if (!notice) return null;
	return (
		<p role="status" className={notice.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
			{notice.text}
		</p>
	);
}

function Stat({ label, value }: { label: string; value: string }) {
	return (
		<div className="rounded-lg border p-3">
			<p className="text-xs text-muted-foreground">{label}</p>
			<p className="mt-1 text-xl font-semibold">{value}</p>
		</div>
	);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="space-y-2">
			<h3 className="text-sm font-semibold">{title}</h3>
			{children}
		</section>
	);
}

function shortUrl(url: string): string {
	try {
		const parsed = new URL(url);
		return `${parsed.pathname}${parsed.search}` || "/";
	} catch {
		return url;
	}
}

function QueryTable({ rows }: { rows: { query: string; clicks: number; impressions: number; position: number }[] }) {
	if (rows.length === 0)
		return <p className="text-sm text-muted-foreground">{tl("Pas encore de données.", "No data yet.")}</p>;
	return (
		<div className="max-h-96 overflow-auto rounded-lg border">
			<Table>
				<TableHeader>
					<TableRow>
						<TableHead>{tl("Requête", "Query")}</TableHead>
						<TableHead className="text-right">{tl("Clics", "Clicks")}</TableHead>
						<TableHead className="text-right">{tl("Impressions", "Impressions")}</TableHead>
						<TableHead className="text-right">{tl("Position moy.", "Avg. position")}</TableHead>
					</TableRow>
				</TableHeader>
				<TableBody>
					{rows.map((row) => (
						<TableRow key={row.query}>
							<TableCell className="max-w-xs truncate">{row.query}</TableCell>
							<TableCell className="text-right">{formatNumber(row.clicks)}</TableCell>
							<TableCell className="text-right">{formatNumber(row.impressions)}</TableCell>
							<TableCell
								className={cn(
									"text-right font-medium",
									row.position <= 3 ? "text-emerald-700" : row.position > 10 ? "text-muted-foreground" : "",
								)}
							>
								{row.position.toLocaleString()}
							</TableCell>
						</TableRow>
					))}
				</TableBody>
			</Table>
		</div>
	);
}

// ── Google ─────────────────────────────────────────────────────────────────

export function GoogleCard({
	brandId,
	view,
	onChanged,
}: {
	brandId: string;
	view: SearchEnginesView["google"];
	onChanged: () => Promise<void>;
}) {
	const [property, setProperty] = useState(view.property ?? "");
	const { busy, notice, act } = useAction(onChanged, googleMessage);
	const snapshot = view.snapshot;

	return (
		<Card>
			<CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
				<div className="space-y-1.5">
					<CardTitle className="flex items-center gap-2">
						<IconBrandGoogle className="size-5" aria-hidden />
						Google Search Console
					</CardTitle>
					<CardDescription className="max-w-2xl">
						{tl(
							"Vos vraies positions sur Google, vos clics et vos impressions, y compris dans AI Overviews et AI Mode, que Google compte dans ces totaux. Et surtout : vos pages clés sont-elles réellement indexées ?",
							"Your real Google positions, clicks and impressions, AI Overviews and AI Mode included (Google counts them in these totals). Above all: are your key pages actually indexed?",
						)}
					</CardDescription>
				</div>
				{view.property && (
					<Button
						size="sm"
						variant="outline"
						disabled={busy}
						onClick={() => act(() => syncGoogleFn({ data: { brandId } }))}
					>
						<IconRefresh />
						{tl("Synchroniser", "Sync")}
					</Button>
				)}
			</CardHeader>
			<CardContent className="space-y-6">
				{!view.serviceAccount ? (
					<p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
						{tl(
							"La connexion Search Console sera disponible dès que l’administrateur de Mentazia l’aura configurée (GOOGLE_SERVICE_ACCOUNT_JSON).",
							"Search Console will be available once Mentazia’s administrator has set it up (GOOGLE_SERVICE_ACCOUNT_JSON).",
						)}
					</p>
				) : (
					<>
						<ol className="list-decimal space-y-3 pl-5 text-sm">
							<li>
								{tl(
									"Dans Search Console : Paramètres → Utilisateurs et autorisations → Ajouter un utilisateur. Collez cette adresse, avec l’autorisation « Restreint » (lecture seule) :",
									"In Search Console: Settings → Users and permissions → Add user. Paste this address with “Restricted” permission (read-only):",
								)}
								<CopyField
									value={view.serviceAccount}
									label={tl("Adresse à ajouter", "Address to add")}
									className="mt-2 sm:max-w-lg"
								/>
							</li>
							<li className="space-y-2">
								<Label htmlFor="gsc-property">
									{tl(
										"Puis indiquez votre propriété, telle qu’elle apparaît dans Search Console :",
										"Then enter your property as Search Console shows it:",
									)}
								</Label>
								<div className="flex flex-col gap-2 sm:flex-row">
									<Input
										id="gsc-property"
										className="sm:max-w-sm"
										placeholder="sc-domain:exemple.com"
										value={property}
										onChange={(event) => setProperty(event.target.value)}
									/>
									<Button
										disabled={busy || property.trim() === ""}
										onClick={() => act(() => connectGoogleFn({ data: { brandId, property } }))}
									>
										{view.property ? tl("Mettre à jour", "Update") : tl("Connecter", "Connect")}
									</Button>
									{view.property && (
										<Button
											variant="ghost"
											disabled={busy}
											onClick={() => act(() => disconnectSearchEngineFn({ data: { brandId, engine: "google" } }))}
										>
											{tl("Déconnecter", "Disconnect")}
										</Button>
									)}
								</div>
							</li>
						</ol>
						<NoticeLine
							notice={notice ?? (view.status === "error" ? { ok: false, text: googleMessage(view.error) } : null)}
						/>
					</>
				)}

				{snapshot && (
					<>
						<p className="text-xs text-muted-foreground">
							{tl(
								`Recherche web, du ${snapshot.performance.startDate} au ${snapshot.performance.endDate} · relevé le ${formatWhen(snapshot.fetchedAt)}`,
								`Web search, ${snapshot.performance.startDate} to ${snapshot.performance.endDate} · fetched ${formatWhen(snapshot.fetchedAt)}`,
							)}
						</p>
						<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
							<Stat label={tl("Clics", "Clicks")} value={formatNumber(snapshot.performance.totals.clicks)} />
							<Stat
								label={tl("Impressions", "Impressions")}
								value={formatNumber(snapshot.performance.totals.impressions)}
							/>
							<Stat
								label={tl("Taux de clic", "Click-through rate")}
								value={formatPercent(snapshot.performance.totals.ctr)}
							/>
							<Stat
								label={tl("Position moyenne", "Average position")}
								value={snapshot.performance.totals.position.toLocaleString()}
							/>
						</div>
						<Section title={tl("Indexation de vos pages clés", "Indexing of your key pages")}>
							<div className="overflow-auto rounded-lg border">
								<Table>
									<TableHeader>
										<TableRow>
											<TableHead>{tl("Page", "Page")}</TableHead>
											<TableHead>{tl("Statut", "Status")}</TableHead>
											<TableHead>{tl("Détail Google", "Google’s detail")}</TableHead>
											<TableHead>{tl("Dernière exploration", "Last crawl")}</TableHead>
										</TableRow>
									</TableHeader>
									<TableBody>
										{snapshot.pages.map((page) => {
											const verdict = verdictLabel(page.verdict);
											return (
												<TableRow key={page.url}>
													<TableCell className="max-w-56 truncate" title={page.url}>
														{shortUrl(page.url)}
													</TableCell>
													<TableCell>
														<span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", verdict.tone)}>
															{verdict.text}
														</span>
													</TableCell>
													<TableCell className="max-w-72 text-sm text-muted-foreground">
														{page.coverageState || "—"}
													</TableCell>
													<TableCell className="text-sm text-muted-foreground">
														{formatWhen(page.lastCrawlTime)}
													</TableCell>
												</TableRow>
											);
										})}
									</TableBody>
								</Table>
							</div>
						</Section>
						<Section title={tl("Vos requêtes sur Google", "Your Google queries")}>
							<QueryTable
								rows={snapshot.performance.queries.map((row) => ({
									query: row.key,
									clicks: row.clicks,
									impressions: row.impressions,
									position: row.position,
								}))}
							/>
						</Section>
					</>
				)}
			</CardContent>
		</Card>
	);
}

// ── Bing ───────────────────────────────────────────────────────────────────

export function BingCard({
	brandId,
	view,
	onChanged,
}: {
	brandId: string;
	view: SearchEnginesView["bing"];
	onChanged: () => Promise<void>;
}) {
	const [apiKey, setApiKey] = useState("");
	const [siteUrl, setSiteUrl] = useState(view.siteUrl ?? "");
	const { busy, notice, act } = useAction(onChanged, bingMessage);
	const snapshot = view.snapshot;

	return (
		<Card>
			<CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
				<div className="space-y-1.5">
					<CardTitle className="flex items-center gap-2">
						<IconBrandBing className="size-5" aria-hidden />
						Bing Webmaster Tools
					</CardTitle>
					<CardDescription className="max-w-2xl">
						{tl(
							"Vos positions sur Bing (le moteur sur lequel s’appuient ChatGPT et Copilot), les sites qui font des liens vers vous, et le dernier passage de Bingbot sur vos pages clés.",
							"Your Bing positions (the engine ChatGPT and Copilot rely on), the sites linking to you, and Bingbot’s last visit to your key pages.",
						)}
					</CardDescription>
				</div>
				{view.keyHint && view.siteUrl && (
					<Button
						size="sm"
						variant="outline"
						disabled={busy}
						onClick={() => act(() => syncBingFn({ data: { brandId } }))}
					>
						<IconRefresh />
						{tl("Synchroniser", "Sync")}
					</Button>
				)}
			</CardHeader>
			<CardContent className="space-y-6">
				<ol className="list-decimal space-y-3 pl-5 text-sm">
					<li>
						{tl(
							"Dans Bing Webmaster Tools (gratuit), ajoutez et vérifiez votre site. Le plus simple : l’importer depuis Search Console.",
							"In Bing Webmaster Tools (free), add and verify your site. Easiest: import it from Search Console.",
						)}
					</li>
					<li>
						{tl(
							"Puis Paramètres → Accès API → Clé API : copiez la clé ici.",
							"Then Settings → API access → API key: copy the key here.",
						)}
					</li>
				</ol>
				<div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
					<div className="space-y-1.5">
						<Label htmlFor="bing-key">{tl("Clé API Bing", "Bing API key")}</Label>
						<Input
							id="bing-key"
							type="password"
							autoComplete="off"
							placeholder={view.keyHint ? tl(`Enregistrée (${view.keyHint})`, `Saved (${view.keyHint})`) : ""}
							value={apiKey}
							onChange={(event) => setApiKey(event.target.value)}
						/>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="bing-site">{tl("Site dans Bing (facultatif)", "Site in Bing (optional)")}</Label>
						<Input
							id="bing-site"
							placeholder="https://www.exemple.com/"
							value={siteUrl}
							onChange={(event) => setSiteUrl(event.target.value)}
						/>
					</div>
					<div className="flex gap-2">
						<Button
							disabled={busy || (apiKey.trim() === "" && !view.keyHint)}
							onClick={() => act(() => connectBingFn({ data: { brandId, apiKey, siteUrl } }))}
						>
							{view.keyHint ? tl("Mettre à jour", "Update") : tl("Connecter", "Connect")}
						</Button>
						{view.keyHint && (
							<Button
								variant="ghost"
								disabled={busy}
								onClick={() => act(() => disconnectSearchEngineFn({ data: { brandId, engine: "bing" } }))}
							>
								{tl("Déconnecter", "Disconnect")}
							</Button>
						)}
					</div>
				</div>
				<p className="text-xs text-muted-foreground">
					{tl(
						"La clé est chiffrée sur nos serveurs et n’est jamais réaffichée. Elle ne sert qu’à lire vos données.",
						"The key is encrypted on our servers and never shown again. It is only used to read your data.",
					)}
				</p>
				<NoticeLine
					notice={notice ?? (view.status === "error" ? { ok: false, text: bingMessage(view.error) } : null)}
				/>

				{snapshot && (
					<>
						<p className="text-xs text-muted-foreground">
							{tl(
								`${snapshot.siteUrl} · 28 derniers jours · relevé le ${formatWhen(snapshot.fetchedAt)}`,
								`${snapshot.siteUrl} · last 28 days · fetched ${formatWhen(snapshot.fetchedAt)}`,
							)}
						</p>
						<Section title={tl("Vos requêtes sur Bing", "Your Bing queries")}>
							<QueryTable rows={snapshot.queries} />
						</Section>
						<div className="grid gap-6 lg:grid-cols-2">
							<Section title={tl("Pages les plus citées par d’autres sites", "Pages most linked from other sites")}>
								{snapshot.links.pages.length === 0 ? (
									<p className="text-sm text-muted-foreground">
										{tl("Aucun lien entrant connu de Bing.", "No inbound link known to Bing.")}
									</p>
								) : (
									<ul className="divide-y rounded-lg border text-sm">
										{snapshot.links.pages.slice(0, 10).map((page) => (
											<li key={page.url} className="flex justify-between gap-3 px-3 py-2">
												<span className="truncate" title={page.url}>
													{shortUrl(page.url)}
												</span>
												<span className="shrink-0 font-medium">
													{formatNumber(page.links)} {tl("liens", "links")}
												</span>
											</li>
										))}
									</ul>
								)}
							</Section>
							<Section title={tl("Dernier passage de Bingbot", "Bingbot’s last visit")}>
								<ul className="divide-y rounded-lg border text-sm">
									{snapshot.pages.map((page) => (
										<li key={page.url} className="flex justify-between gap-3 px-3 py-2">
											<span className="truncate" title={page.url}>
												{shortUrl(page.url)}
											</span>
											<span className={cn("shrink-0", page.lastCrawled ? "" : "text-rose-700")}>
												{page.lastCrawled
													? `${formatWhen(page.lastCrawled)}${page.httpStatus && page.httpStatus !== 200 ? ` · HTTP ${page.httpStatus}` : ""}`
													: tl("Jamais explorée", "Never crawled")}
											</span>
										</li>
									))}
								</ul>
							</Section>
						</div>
					</>
				)}
			</CardContent>
		</Card>
	);
}
