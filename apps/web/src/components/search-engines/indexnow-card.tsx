/** IndexNow: the key file to put online, then automatic notices to Bing for every changed page. */

import { IconBolt, IconDownload } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Switch } from "@workspace/ui/components/switch";
import { useState } from "react";
import { CopyField } from "@/components/copy-button";
import { WORDPRESS_PLUGIN_URL } from "@/components/site-audit/wordpress-card";
import { runIndexNowFn, type SearchEnginesView, setupIndexNowFn } from "@/server/search-engines-fn";
import { formatWhen, indexNowMessage } from "./labels";
import { AdminOnlyNote } from "./ui-parts";

export function IndexNowCard({
	brandId,
	view,
	canManage,
	onChanged,
}: {
	brandId: string;
	view: SearchEnginesView["indexnow"];
	/** Submitting the site to search engines reaches outside Mentazia: org admins only. */
	canManage: boolean;
	onChanged: () => Promise<void>;
}) {
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

	const act = async (work: () => Promise<unknown>) => {
		setBusy(true);
		setNotice(null);
		try {
			const result = (await work()) as
				| { ok?: boolean; reason?: string; outcome?: string; submitted?: number }
				| undefined;
			if (result && "ok" in result && (result.outcome || result.reason)) {
				setNotice({
					ok: Boolean(result.ok),
					text: indexNowMessage(result.outcome ?? result.reason ?? null, result.submitted ?? 0),
				});
			}
			await onChanged();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};

	const keyFileHref = view.key ? `data:text/plain;charset=utf-8,${encodeURIComponent(view.key)}` : undefined;

	return (
		<Card>
			<CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4">
				<div className="space-y-1.5">
					<CardTitle className="flex items-center gap-2">
						<IconBolt className="size-5 text-amber-500" aria-hidden />
						IndexNow
					</CardTitle>
					<CardDescription className="max-w-2xl">
						{tl(
							"Prévient Bing dès qu’une page est publiée ou modifiée, au lieu d’attendre le passage de son robot. ChatGPT s’appuie largement sur Bing : c’est souvent le moyen le plus rapide d’y apparaître. Bing partage ces signaux avec Yandex, Seznam et Naver.",
							"Tells Bing the moment a page is published or changed, instead of waiting for its crawler. ChatGPT relies heavily on Bing: this is often the fastest way to show up there. Bing shares these signals with Yandex, Seznam and Naver.",
						)}
					</CardDescription>
				</div>
				<div className="flex items-center gap-2">
					<label htmlFor="indexnow-on" className="text-sm">
						{tl("Envoi automatique chaque nuit", "Automatic nightly submission")}
					</label>
					<Switch
						id="indexnow-on"
						checked={view.enabled}
						disabled={busy || !canManage}
						onCheckedChange={(enabled) => act(() => setupIndexNowFn({ data: { brandId, enabled } }))}
					/>
				</div>
			</CardHeader>
			<CardContent className="space-y-5">
				{!canManage && <AdminOnlyNote />}
				{!view.key ? (
					<Button
						disabled={busy || !canManage}
						onClick={() => act(() => setupIndexNowFn({ data: { brandId, enabled: true } }))}
					>
						{tl("Activer IndexNow", "Turn on IndexNow")}
					</Button>
				) : (
					<>
						<ol className="list-decimal space-y-3 pl-5 text-sm">
							<li>
								<p>
									{tl(
										"Mettez en ligne un fichier texte contenant uniquement votre clé, à cette adresse exacte :",
										"Put online a text file containing only your key, at this exact address:",
									)}
								</p>
								<div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
									<CopyField
										value={view.keyFileUrl ?? ""}
										label={tl("Adresse du fichier", "File address")}
										className="sm:max-w-lg"
									/>
									<Button
										size="sm"
										variant="outline"
										render={<a href={keyFileHref} download={`${view.key}.txt`} />}
										nativeButton={false}
									>
										<IconDownload />
										{tl("Télécharger le fichier", "Download the file")}
									</Button>
								</div>
								<p className="mt-2 text-muted-foreground">
									{tl("Sur WordPress, rien à faire : l’", "On WordPress, nothing to do: the ")}
									<a href={WORDPRESS_PLUGIN_URL} className="underline underline-offset-4">
										{tl("extension Mentazia GEO", "Mentazia GEO plugin")}
									</a>
									{tl(
										" publie sa propre clé et prévient Bing à chaque publication.",
										" publishes its own key and tells Bing at every publication.",
									)}
								</p>
							</li>
							<li>
								{tl(
									"Cliquez sur « Envoyer » : Mentazia vérifie le fichier puis transmet les pages de votre sitemap. Ensuite, chaque nuit, seules les pages modifiées sont envoyées.",
									"Click “Send”: Mentazia checks the file, then submits your sitemap’s pages. Then, every night, only changed pages are sent.",
								)}
							</li>
						</ol>
						<div className="flex flex-wrap items-center gap-2">
							<Button
								disabled={busy || !canManage}
								onClick={() => act(() => runIndexNowFn({ data: { brandId, all: false } }))}
							>
								{tl("Envoyer les pages modifiées", "Send changed pages")}
							</Button>
							<Button
								variant="outline"
								disabled={busy || !canManage}
								onClick={() => act(() => runIndexNowFn({ data: { brandId, all: true } }))}
							>
								{tl("Tout renvoyer", "Send everything")}
							</Button>
							{view.verifiedAt && (
								<Badge className="bg-emerald-100 text-emerald-900 hover:bg-emerald-100">
									{tl("Clé vérifiée", "Key verified")}
								</Badge>
							)}
						</div>
						{notice ? (
							<p role="status" className={notice.ok ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
								{notice.text}
							</p>
						) : (
							view.lastOutcome && (
								<p className="text-sm text-muted-foreground">
									{tl("Dernier envoi", "Last submission")} ({formatWhen(view.lastAt)}) :{" "}
									{indexNowMessage(view.lastOutcome, view.lastCount)}
								</p>
							)
						)}
					</>
				)}
			</CardContent>
		</Card>
	);
}
