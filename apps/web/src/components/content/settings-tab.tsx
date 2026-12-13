/** What the drafts are written from (description, tone) and the WordPress link. */

import { IconBrandWordpress, IconPlugConnected, IconTrash } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Textarea } from "@workspace/ui/components/textarea";
import { useState } from "react";
import { formatWhen } from "@/components/search-engines/labels";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import { removeWordPressFn, saveContentContextFn, saveWordPressFn, testWordPressFn } from "@/server/content-fn";
import { wordpressMessage } from "./labels";
import type { ContentOverview } from "./types";

const DESCRIPTION_MAX = 4000;
const TONE_MAX = 500;

function ContextCard({
	brandId,
	overview,
	onChanged,
}: {
	brandId: string;
	overview: ContentOverview;
	onChanged: () => Promise<void>;
}) {
	const [description, setDescription] = useState(overview.description);
	const [tone, setTone] = useState(overview.tone);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const save = async () => {
		setBusy(true);
		setNotice(null);
		try {
			await saveContentContextFn({ data: { brandId, description, tone } });
			setNotice({ ok: true, text: tl("Enregistré.", "Saved.") });
			await onChanged();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Votre marque, pour la rédaction", "Your Brand, for Writing")}</CardTitle>
				<CardDescription>
					{tl(
						"Ce que l’agent doit savoir : ce que vous vendez, à qui, où, et ce qui vous distingue. Il ne s’appuie que sur ces informations et un extrait de votre site, et n’invente ni chiffres, ni prix, ni témoignages.",
						"What the agent needs to know: what you sell, to whom, where, and what sets you apart. It only relies on this and an excerpt of your site, and never invents figures, prices or testimonials.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="space-y-1.5">
					<Label htmlFor="content-description">{tl("Description de la marque", "Brand Description")}</Label>
					<Textarea
						id="content-description"
						rows={6}
						maxLength={DESCRIPTION_MAX}
						value={description}
						onChange={(e) => setDescription(e.target.value)}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="content-tone">{tl("Ton", "Tone")}</Label>
					<Input
						id="content-tone"
						maxLength={TONE_MAX}
						placeholder={tl("Ex. : chaleureux, vouvoiement, phrases courtes", "E.g. warm, formal, short sentences")}
						value={tone}
						onChange={(e) => setTone(e.target.value)}
					/>
				</div>
				<div className="flex items-center gap-3">
					<Button onClick={save} disabled={busy}>
						{tl("Enregistrer", "Save")}
					</Button>
					<NoticeLine notice={notice} />
				</div>
			</CardContent>
		</Card>
	);
}

function WordPressReadOnly({ view }: { view: ContentOverview["wordpress"] }) {
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconBrandWordpress className="size-5" />
					WordPress
				</CardTitle>
			</CardHeader>
			<CardContent className="space-y-2 text-sm">
				<p>
					{view.siteUrl
						? tl(`Site relié : ${view.siteUrl}.`, `Linked site: ${view.siteUrl}.`)
						: tl("Aucun site relié.", "No site linked.")}
				</p>
				<p className="rounded-lg bg-muted/60 p-3 text-muted-foreground">
					{tl(
						"Seul un administrateur de l’organisation peut modifier la connexion WordPress. Vous pouvez envoyer des brouillons au site relié.",
						"Only an organization admin can change the WordPress connection. You can send drafts to the linked site.",
					)}
				</p>
			</CardContent>
		</Card>
	);
}

function WordPressCard({
	brandId,
	overview,
	onChanged,
}: {
	brandId: string;
	overview: ContentOverview;
	onChanged: () => Promise<void>;
}) {
	const view = overview.wordpress;
	const [siteUrl, setSiteUrl] = useState(view.siteUrl ?? "");
	const [username, setUsername] = useState(view.username ?? "");
	const [password, setPassword] = useState("");
	const [type, setType] = useState<"posts" | "pages">(view.type);
	const [busy, setBusy] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const act = async (work: () => Promise<{ ok: boolean; code?: string; name?: string }>) => {
		setBusy(true);
		setNotice(null);
		try {
			const result = await work();
			setNotice(
				result.ok
					? {
							ok: true,
							text: result.name
								? tl(`Connecté en tant que ${result.name}.`, `Connected as ${result.name}.`)
								: tl("Fait.", "Done."),
						}
					: { ok: false, text: wordpressMessage(result.code ?? "api") },
			);
			setPassword("");
			await onChanged();
		} catch (err) {
			setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setBusy(false);
		}
	};
	const linked = Boolean(view.siteUrl && view.hasPassword);
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconBrandWordpress className="size-5" />
					WordPress
				</CardTitle>
				<CardDescription>
					{tl(
						"Envoyez vos brouillons sur votre site WordPress, toujours en brouillon : vous relisez et publiez depuis WordPress. Créez un mot de passe d’application dans WordPress (Comptes > Profil > Mots de passe d’application) ; votre mot de passe habituel n’est jamais demandé. Identifiant et mot de passe sont chiffrés.",
						"Send your drafts to your WordPress site, always as drafts: you review and publish from WordPress. Create an application password in WordPress (Users > Profile > Application Passwords); your usual password is never asked for. Username and password are encrypted.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-4">
				<div className="grid gap-4 md:grid-cols-2">
					<div className="space-y-1.5 md:col-span-2">
						<Label htmlFor="wp-url">{tl("Adresse du site (HTTPS)", "Site Address (HTTPS)")}</Label>
						<Input
							id="wp-url"
							placeholder="https://www.example.com"
							value={siteUrl}
							onChange={(e) => setSiteUrl(e.target.value)}
						/>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="wp-user">{tl("Identifiant WordPress", "WordPress Username")}</Label>
						<Input id="wp-user" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} />
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="wp-password">{tl("Mot de passe d’application", "Application Password")}</Label>
						<Input
							id="wp-password"
							type="password"
							autoComplete="new-password"
							placeholder={
								view.hasPassword
									? tl("Inchangé si vide (même site et identifiant)", "Unchanged if empty (same site and username)")
									: ""
							}
							value={password}
							onChange={(e) => setPassword(e.target.value)}
						/>
					</div>
					<div className="space-y-1.5">
						<Label htmlFor="wp-type">{tl("Créer des", "Create")}</Label>
						<Select
							items={{ posts: tl("Articles", "Posts"), pages: tl("Pages", "Pages") }}
							value={type}
							onValueChange={(value) => setType(value === "pages" ? "pages" : "posts")}
						>
							<SelectTrigger id="wp-type" className="w-40">
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="posts">{tl("Articles", "Posts")}</SelectItem>
								<SelectItem value="pages">{tl("Pages", "Pages")}</SelectItem>
							</SelectContent>
						</Select>
					</div>
				</div>
				{view.status && (
					<p className={view.status === "ok" ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
						{wordpressMessage(view.status)} ({formatWhen(view.checkedAt)})
					</p>
				)}
				<div className="flex flex-wrap items-center gap-2">
					<Button
						disabled={busy || !siteUrl.trim() || !username.trim() || (!password && !view.hasPassword)}
						onClick={() =>
							act(() =>
								saveWordPressFn({ data: { brandId, siteUrl, username, password: password || undefined, type } }),
							)
						}
					>
						{tl("Enregistrer et vérifier", "Save and Check")}
					</Button>
					{linked && (
						<>
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => act(() => testWordPressFn({ data: { brandId } }))}
							>
								<IconPlugConnected />
								{tl("Tester", "Test")}
							</Button>
							<Button
								variant="ghost"
								className="text-destructive"
								disabled={busy}
								onClick={() =>
									act(async () => {
										await removeWordPressFn({ data: { brandId } });
										setSiteUrl("");
										setUsername("");
										return { ok: true };
									})
								}
							>
								<IconTrash />
								{tl("Délier", "Unlink")}
							</Button>
						</>
					)}
				</div>
				<NoticeLine notice={notice} />
			</CardContent>
		</Card>
	);
}

export function ContentSettingsTab({
	brandId,
	overview,
	onChanged,
}: {
	brandId: string;
	overview: ContentOverview;
	onChanged: () => Promise<void>;
}) {
	return (
		<div className="space-y-6">
			<ContextCard brandId={brandId} overview={overview} onChanged={onChanged} />
			{overview.canManage ? (
				<WordPressCard brandId={brandId} overview={overview} onChanged={onChanged} />
			) : (
				<WordPressReadOnly view={overview.wordpress} />
			)}
		</div>
	);
}
