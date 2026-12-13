import { IconMailForward, IconSend } from "@tabler/icons-react";
import { tl } from "@workspace/i18n";
import type { ReportScheduleSettings } from "@workspace/lib/agency";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Label } from "@workspace/ui/components/label";
import { Switch } from "@workspace/ui/components/switch";
import { Textarea } from "@workspace/ui/components/textarea";
import { useId, useState } from "react";
import { ChoiceGroup } from "@/components/choice-group";
import { errorMessage, formatDateTime } from "@/components/sharing/format";
import { AdminOnlyNotice } from "@/components/sharing/share-links-card";
import { saveReportScheduleFn, sendTestReportFn } from "@/server/sharing-fn";

const MAX_RECIPIENTS = 10;
/** A pasted list may use commas, semicolons, spaces or new lines between addresses. */
const RECIPIENT_SEPARATORS = [",", ";", " ", "\t", "\r"];

type Frequency = ReportScheduleSettings["frequency"];
type ReportLocale = ReportScheduleSettings["locale"];

export function parseRecipients(text: string): string[] {
	const lines = RECIPIENT_SEPARATORS.reduce((acc, separator) => acc.replaceAll(separator, "\n"), text).split("\n");
	return [...new Set(lines.map((value) => value.trim().toLowerCase()))].filter(Boolean);
}

/** A first check so a typo is named here; the server validates for real. */
function looksLikeEmail(value: string): boolean {
	const at = value.indexOf("@");
	return at > 0 && value.indexOf(".", at) > at + 1 && !value.endsWith(".");
}

function nextSendText(schedule: ReportScheduleSettings): string {
	if (!schedule.enabled) return tl("L’envoi automatique est désactivé.", "Scheduled sending is off.");
	return tl(
		`Prochain envoi : ${formatDateTime(schedule.nextSendAt)}.`,
		`Next send: ${formatDateTime(schedule.nextSendAt)}.`,
	);
}

export function ReportScheduleCard({
	brandId,
	schedule,
	emailConfigured,
	canManage,
	onSaved,
}: {
	brandId: string;
	schedule: ReportScheduleSettings;
	emailConfigured: boolean;
	canManage: boolean;
	onSaved: () => void;
}) {
	const switchId = useId();
	const recipientsId = useId();
	const [enabled, setEnabled] = useState(schedule.enabled);
	const [frequency, setFrequency] = useState<Frequency>(schedule.frequency);
	const [locale, setLocale] = useState<ReportLocale>(schedule.locale);
	const [recipients, setRecipients] = useState(schedule.recipients.join("\n"));
	const [busy, setBusy] = useState<null | "save" | "test">(null);
	const [notice, setNotice] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);

	async function run(kind: "save" | "test", action: () => Promise<string>) {
		setBusy(kind);
		setError(null);
		setNotice(null);
		try {
			setNotice(await action());
			onSaved();
		} catch (cause) {
			setError(errorMessage(cause));
		} finally {
			setBusy(null);
		}
	}

	const save = () =>
		run("save", async () => {
			const list = parseRecipients(recipients);
			if (list.length > MAX_RECIPIENTS) {
				throw new Error(tl(`${MAX_RECIPIENTS} destinataires au maximum.`, `${MAX_RECIPIENTS} recipients at most.`));
			}
			const invalid = list.filter((email) => !looksLikeEmail(email));
			if (invalid.length > 0) {
				throw new Error(tl(`Adresse invalide : ${invalid.join(", ")}`, `Invalid address: ${invalid.join(", ")}`));
			}
			if (enabled && list.length === 0) {
				throw new Error(tl("Ajoutez au moins un destinataire.", "Add at least one recipient."));
			}
			const saved = await saveReportScheduleFn({ data: { brandId, enabled, frequency, locale, recipients: list } });
			setRecipients(saved.recipients.join("\n"));
			return tl("Programmation enregistrée.", "Schedule saved.");
		});

	const sendTest = () =>
		run("test", async () => {
			const { sentTo } = await sendTestReportFn({ data: { brandId, frequency, locale } });
			return tl(`Rapport de test envoyé à ${sentTo}.`, `Test report sent to ${sentTo}.`);
		});

	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconMailForward className="size-5" aria-hidden />
					{tl("Envoi automatique du rapport", "Scheduled Report E-mails")}
				</CardTitle>
				<CardDescription>
					{tl(
						"Le rapport PDF part tout seul chez vos clients, avec un lien vers leur tableau de bord en ligne. Chaque destinataire peut se désinscrire en un clic.",
						"The PDF report goes out to your clients on its own, with a link to their live dashboard. Each recipient can unsubscribe in one click.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-5">
				{!emailConfigured && (
					<Alert>
						<AlertDescription>
							{tl(
								"L’envoi d’e-mails n’est pas configuré sur ce serveur (RESEND_API_KEY et RESEND_FROM_EMAIL) : rien ne partira.",
								"E-mail isn’t configured on this server (RESEND_API_KEY and RESEND_FROM_EMAIL): nothing will be sent.",
							)}
						</AlertDescription>
					</Alert>
				)}
				{!canManage && <AdminOnlyNotice />}
				<div className="flex items-center gap-3">
					<Switch id={switchId} checked={enabled} onCheckedChange={setEnabled} disabled={!canManage} />
					<Label htmlFor={switchId}>{tl("Envoyer automatiquement", "Send Automatically")}</Label>
				</div>
				<div className="flex flex-wrap gap-6">
					<div className="space-y-1.5">
						<p className="text-sm font-medium">{tl("Rythme", "Frequency")}</p>
						<ChoiceGroup
							label={tl("Rythme", "Frequency")}
							value={frequency}
							onChange={setFrequency}
							options={[
								{ value: "monthly", label: tl("Mensuel (le 1er)", "Monthly (on the 1st)") },
								{ value: "weekly", label: tl("Hebdomadaire (le lundi)", "Weekly (on Monday)") },
							]}
						/>
					</div>
					<div className="space-y-1.5">
						<p className="text-sm font-medium">{tl("Langue", "Language")}</p>
						<ChoiceGroup
							label={tl("Langue", "Language")}
							value={locale}
							onChange={setLocale}
							options={[
								{ value: "fr", label: "Français" },
								{ value: "en", label: "English" },
							]}
						/>
					</div>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor={recipientsId}>{tl("Destinataires", "Recipients")}</Label>
					<Textarea
						id={recipientsId}
						rows={4}
						value={recipients}
						readOnly={!canManage}
						placeholder={"direction@client.example\nmarketing@client.example"}
						onChange={(e) => setRecipients(e.target.value)}
						aria-describedby={`${recipientsId}-help`}
					/>
					<p id={`${recipientsId}-help`} className="text-xs text-muted-foreground">
						{tl(
							`Une adresse par ligne, ${MAX_RECIPIENTS} au maximum. Le rapport couvre les 30 derniers jours (mensuel) ou les 7 derniers jours (hebdomadaire).`,
							`One address per line, ${MAX_RECIPIENTS} at most. The report covers the last 30 days (monthly) or 7 days (weekly).`,
						)}
					</p>
				</div>
				{schedule.unsubscribed.length > 0 && (
					<div className="space-y-1 text-sm">
						<ul className="space-y-1">
							{schedule.unsubscribed.map((email) => (
								<li key={email} className="flex flex-wrap items-center gap-2">
									<span className="font-mono text-xs">{email}</span>
									<Badge variant="outline">{tl("désinscrite", "unsubscribed")}</Badge>
								</li>
							))}
						</ul>
						<p className="text-muted-foreground">
							{tl(
								"Ces adresses ne reçoivent plus le rapport, même si vous les gardez dans la liste. Seule la personne concernée peut se réinscrire, avec le lien de désinscription de son e-mail.",
								"These addresses no longer receive the report, even if you keep them in the list. Only the person can subscribe again, with the unsubscribe link in their e-mail.",
							)}
						</p>
					</div>
				)}
				<p className="text-sm text-muted-foreground">{nextSendText(schedule)}</p>
				<div className="flex flex-wrap gap-3">
					<Button type="button" onClick={save} disabled={busy !== null || !canManage}>
						{tl("Enregistrer", "Save")}
					</Button>
					<Button type="button" variant="outline" onClick={sendTest} disabled={busy !== null || !emailConfigured}>
						<IconSend className="size-4" />
						{tl("M’envoyer un test", "Send Me a Test")}
					</Button>
				</div>
				{notice && (
					<p role="status" className="text-sm text-emerald-700">
						{notice}
					</p>
				)}
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
					</p>
				)}
			</CardContent>
		</Card>
	);
}
