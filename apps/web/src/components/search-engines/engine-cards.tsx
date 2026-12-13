/**
 * Google Search Console and Bing Webmaster Tools: how to link them, then what
 * they report (clicks, impressions, average positions). Page-by-page indexing and
 * inbound links have their own tabs.
 */

import { IconBrandBing, IconBrandGoogle, IconRefresh } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table";
import { cn } from "@workspace/ui/lib/utils";
import { useState } from "react";
import { CopyField } from "@/components/copy-button";
import {
	connectBingFn,
	connectGoogleFn,
	disconnectSearchEngineFn,
	type SearchEnginesView,
	syncBingFn,
	syncGoogleFn,
} from "@/server/search-engines-fn";
import { bingMessage, formatNumber, formatPercent, formatWhen, googleMessage } from "./labels";
import { AdminOnlyNote, NoticeLine, Section, Stat, useAction } from "./ui-parts";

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
	canManage,
	onChanged,
}: {
	brandId: string;
	view: SearchEnginesView["google"];
	canManage: boolean;
	onChanged: () => Promise<void>;
}) {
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
				<GoogleSetup brandId={brandId} view={view} canManage={canManage} busy={busy} act={act} />
				<NoticeLine
					notice={notice ?? (view.status === "error" ? { ok: false, text: googleMessage(view.error) } : null)}
				/>
				{snapshot && <GoogleSnapshotView snapshot={snapshot} />}
			</CardContent>
		</Card>
	);
}

function GoogleSetup({
	brandId,
	view,
	canManage,
	busy,
	act,
}: {
	brandId: string;
	view: SearchEnginesView["google"];
	canManage: boolean;
	busy: boolean;
	act: ReturnType<typeof useAction>["act"];
}) {
	const [property, setProperty] = useState(view.property ?? "");
	if (!view.serviceAccount) {
		return (
			<p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
				{tl(
					"La connexion Search Console sera disponible dès que l’administrateur de Mentazia l’aura configurée (GOOGLE_SERVICE_ACCOUNT_JSON).",
					"Search Console will be available once Mentazia’s administrator has set it up (GOOGLE_SERVICE_ACCOUNT_JSON).",
				)}
			</p>
		);
	}
	if (!canManage) {
		return (
			<AdminOnlyNote>
				{view.property
					? tl(`Propriété reliée : ${view.property}.`, `Linked property: ${view.property}.`)
					: tl("Aucune propriété reliée.", "No property linked.")}
			</AdminOnlyNote>
		);
	}
	return (
		<ol className="list-decimal space-y-3 pl-5 text-sm">
			<li>
				{tl(
					"Vérifiez votre site (carte ci-dessus), puis dans Search Console : Paramètres → Utilisateurs et autorisations → Ajouter un utilisateur. Collez cette adresse, avec l’autorisation « Restreint » (lecture seule) :",
					"Verify your site (card above), then in Search Console: Settings → Users and permissions → Add user. Paste this address with “Restricted” permission (read-only):",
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
	);
}

function GoogleSnapshotView({ snapshot }: { snapshot: NonNullable<SearchEnginesView["google"]["snapshot"]> }) {
	return (
		<>
			<p className="text-xs text-muted-foreground">
				{tl(
					`Recherche web, du ${snapshot.performance.startDate} au ${snapshot.performance.endDate} · relevé le ${formatWhen(snapshot.fetchedAt)}`,
					`Web search, ${snapshot.performance.startDate} to ${snapshot.performance.endDate} · fetched ${formatWhen(snapshot.fetchedAt)}`,
				)}
			</p>
			<div className="grid grid-cols-2 gap-3 md:grid-cols-4">
				<Stat label={tl("Clics", "Clicks")} value={formatNumber(snapshot.performance.totals.clicks)} />
				<Stat label={tl("Impressions", "Impressions")} value={formatNumber(snapshot.performance.totals.impressions)} />
				<Stat label={tl("Taux de clic", "Click-through rate")} value={formatPercent(snapshot.performance.totals.ctr)} />
				<Stat
					label={tl("Position moyenne", "Average position")}
					value={snapshot.performance.totals.position.toLocaleString()}
				/>
			</div>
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
	);
}

// ── Bing ───────────────────────────────────────────────────────────────────

export function BingCard({
	brandId,
	view,
	canManage,
	onChanged,
}: {
	brandId: string;
	view: SearchEnginesView["bing"];
	canManage: boolean;
	onChanged: () => Promise<void>;
}) {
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
				{canManage ? (
					<BingForm brandId={brandId} view={view} busy={busy} act={act} />
				) : (
					<AdminOnlyNote>
						{view.siteUrl
							? tl(`Site relié : ${view.siteUrl}.`, `Linked site: ${view.siteUrl}.`)
							: tl("Aucun site relié.", "No site linked.")}
					</AdminOnlyNote>
				)}
				<NoticeLine
					notice={notice ?? (view.status === "error" ? { ok: false, text: bingMessage(view.error) } : null)}
				/>
				{snapshot && <BingSnapshotView snapshot={snapshot} />}
			</CardContent>
		</Card>
	);
}

function BingForm({
	brandId,
	view,
	busy,
	act,
}: {
	brandId: string;
	view: SearchEnginesView["bing"];
	busy: boolean;
	act: ReturnType<typeof useAction>["act"];
}) {
	const [apiKey, setApiKey] = useState("");
	const [siteUrl, setSiteUrl] = useState(view.siteUrl ?? "");
	return (
		<>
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
		</>
	);
}

function BingSnapshotView({ snapshot }: { snapshot: NonNullable<SearchEnginesView["bing"]["snapshot"]> }) {
	return (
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
			<p className="text-xs text-muted-foreground">
				{tl(
					"L’indexation page par page est dans l’onglet « Indexation », les liens entrants dans « Liens ».",
					"Page-by-page indexing is in the “Indexing” tab, inbound links in “Links”.",
				)}
			</p>
		</>
	);
}
