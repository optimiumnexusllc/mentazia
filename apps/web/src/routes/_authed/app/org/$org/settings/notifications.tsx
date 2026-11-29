import { createFileRoute, useRouter } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Label } from "@workspace/ui/components/label";
import { Switch } from "@workspace/ui/components/switch";
import { useState } from "react";
import { pageHead } from "@/lib/route-head";
import {
	getNotificationSettingsFn,
	sendDigestPreviewFn,
	updateNotificationSettingsFn,
} from "@/server/notifications-fn";

export const Route = createFileRoute("/_authed/app/org/$org/settings/notifications")({
	staticData: { crumb: "Notifications" },
	loader: () => getNotificationSettingsFn(),
	head: pageHead({ title: "Notifications", description: "Choisissez les e-mails que vous recevez." }),
	component: NotificationsPage,
});

function NotificationsPage() {
	const settings = Route.useLoaderData();
	const router = useRouter();
	const [weeklyDigest, setWeeklyDigest] = useState(settings.weeklyDigest);
	const [saving, setSaving] = useState(false);
	const [sending, setSending] = useState(false);
	const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

	async function toggle(next: boolean) {
		setWeeklyDigest(next);
		setSaving(true);
		setMessage(null);
		try {
			await updateNotificationSettingsFn({ data: { weeklyDigest: next } });
			await router.invalidate();
		} catch (error) {
			setWeeklyDigest(!next);
			setMessage({ kind: "error", text: error instanceof Error ? error.message : String(error) });
		} finally {
			setSaving(false);
		}
	}

	async function sendPreview() {
		setSending(true);
		setMessage(null);
		try {
			const result = await sendDigestPreviewFn();
			setMessage(
				result.sent > 0
					? {
							kind: "ok",
							text: tl("Aperçu envoyé : vérifiez votre boîte de réception.", "Preview sent: check your inbox."),
						}
					: {
							kind: "error",
							text: tl(
								"L’aperçu n’a pas pu être envoyé. Vérifiez que votre adresse e-mail est confirmée.",
								"The preview couldn’t be sent. Check that your email address is verified.",
							),
						},
			);
		} catch (error) {
			setMessage({ kind: "error", text: error instanceof Error ? error.message : String(error) });
		} finally {
			setSending(false);
		}
	}

	const lastSent = settings.lastDigestAt
		? new Intl.DateTimeFormat(getLocale() === "en" ? "en-US" : "fr-FR", {
				dateStyle: "long",
				timeZone: "UTC",
			}).format(new Date(settings.lastDigestAt))
		: null;

	return (
		<div className="max-w-2xl space-y-6">
			<div>
				<h1 className="text-3xl font-bold">Notifications</h1>
				<p className="mt-1 text-muted-foreground">
					Ces réglages s’appliquent à votre compte, dans toutes vos organisations.
				</p>
			</div>

			{!settings.emailConfigured && (
				<Alert>
					<AlertDescription>
						L’envoi d’e-mails n’est pas encore configuré sur ce serveur. Ajoutez RESEND_API_KEY et RESEND_FROM_EMAIL
						pour activer le bilan hebdomadaire.
					</AlertDescription>
				</Alert>
			)}

			<Card>
				<CardHeader>
					<CardTitle>Bilan hebdomadaire de visibilité IA</CardTitle>
					<CardDescription>
						Chaque lundi matin : votre visibilité dans ChatGPT, Gemini, Perplexity et les autres assistants, son
						évolution sur 7 jours, les concurrents qui vous dépassent et vos meilleures opportunités. Une alerte
						apparaît en tête dès qu’un chiffre bouge de façon significative.
					</CardDescription>
				</CardHeader>
				<CardContent className="space-y-4">
					<div className="flex items-center justify-between gap-4">
						<Label htmlFor="weekly-digest">Recevoir le bilan du lundi</Label>
						<Switch id="weekly-digest" checked={weeklyDigest} disabled={saving} onCheckedChange={toggle} />
					</div>
					{lastSent && (
						<p className="text-sm text-muted-foreground">
							{tl(`Dernier envoi : ${lastSent}`, `Last sent: ${lastSent}`)}
						</p>
					)}
					<div className="flex flex-wrap items-center gap-3">
						<Button variant="outline" onClick={sendPreview} disabled={sending || !settings.emailConfigured}>
							{sending ? "Envoi…" : "M’envoyer un aperçu maintenant"}
						</Button>
					</div>
					{message && (
						<p className={message.kind === "ok" ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
							{message.text}
						</p>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
