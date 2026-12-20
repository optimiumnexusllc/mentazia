import { useQuery, useQueryClient } from "@tanstack/react-query";
import { intlLocale, tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Switch } from "@workspace/ui/components/switch";
import { useState } from "react";
import { CopyButton } from "@/components/copy-button";
import { AdminOnlyNote, type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import {
	addAlertChannelFn,
	deleteAlertChannelFn,
	deleteAlertRuleFn,
	getAlertsFn,
	saveAlertRuleFn,
	testAlertChannelFn,
} from "@/server/lab-fn";
import { CheckRow } from "./check-row";

const SELECT_CLASS = "h-9 rounded-md border bg-background px-2 text-sm";
const DEFAULT_INTERVAL_HOURS = 24;

type ChannelKind = "email" | "slack" | "teams" | "webhook";
type RuleKind = "visibility-drop" | "competitor-ahead" | "accuracy-error" | "new-source" | "anomaly";
type Settings = NonNullable<Awaited<ReturnType<typeof getAlertsFn>>["settings"]>;

const CHANNEL_LABEL: Record<ChannelKind, () => string> = {
	email: () => tl("E-mail", "E-mail"),
	slack: () => "Slack",
	teams: () => "Microsoft Teams",
	webhook: () => tl("Webhook", "Webhook"),
};

const TARGET_HINT: Record<ChannelKind, () => string> = {
	email: () => tl("Adresses séparées par des virgules", "Addresses separated by commas"),
	slack: () => "https://hooks.slack.com/services/…",
	teams: () => tl("Adresse du workflow « Webhook » de Teams", "Address of the Teams “Webhook” workflow"),
	webhook: () => "https://",
};

const RULE_KINDS: { kind: RuleKind; label: () => string; help: () => string }[] = [
	{
		kind: "visibility-drop",
		label: () => tl("Chute de visibilité", "Visibility Drop"),
		help: () =>
			tl(
				"Visibilité des 7 derniers jours inférieure d’au moins X points aux 4 semaines d’avant.",
				"Visibility over the last 7 days at least X points below the 4 weeks before.",
			),
	},
	{
		kind: "competitor-ahead",
		label: () => tl("Concurrent qui passe devant", "Competitor Moving Ahead"),
		help: () =>
			tl(
				"Un concurrent cité plus souvent que vous cette semaine.",
				"A competitor named more often than you this week.",
			),
	},
	{
		kind: "accuracy-error",
		label: () => tl("Nouvelle erreur d’exactitude", "New Accuracy Error"),
		help: () => tl("Une IA affirme une information fausse sur vous.", "An AI states something wrong about you."),
	},
	{
		kind: "new-source",
		label: () => tl("Nouvelle source citée", "New Cited Source"),
		help: () => tl("Un site jamais cité les 4 semaines d’avant.", "A site never cited in the 4 weeks before."),
	},
	{
		kind: "anomaly",
		label: () => tl("Anomalie", "Anomaly"),
		help: () =>
			tl(
				"Chute ou hausse inhabituelle par modèle, par question ou par concurrent.",
				"Unusual drop or rise by model, question or competitor.",
			),
	},
];

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function Channels({ brandId, settings, onChanged }: { brandId: string; settings: Settings; onChanged: () => void }) {
	const [kind, setKind] = useState<ChannelKind>("email");
	const [label, setLabel] = useState("");
	const [target, setTarget] = useState("");
	const [secret, setSecret] = useState<string | null>(null);
	const [notice, setNotice] = useState<Notice>(null);
	const add = async () => {
		setNotice(null);
		try {
			const result = await addAlertChannelFn({ data: { brandId, kind, label, target } });
			setSecret(result?.secret ?? null);
			setLabel("");
			setTarget("");
			onChanged();
		} catch (error) {
			setNotice({ ok: false, text: errorText(error) });
		}
	};
	const test = async (id: string) => {
		setNotice(null);
		try {
			const result = await testAlertChannelFn({ data: { brandId, id } });
			setNotice(
				result.ok
					? { ok: true, text: tl("Message de test envoyé.", "Test message sent.") }
					: { ok: false, text: tl(`Échec de l’envoi : ${result.error}`, `Sending failed: ${result.error}`) },
			);
			onChanged();
		} catch (error) {
			setNotice({ ok: false, text: errorText(error) });
		}
	};
	return (
		<Card>
			<CardHeader>
				<CardTitle className="text-base">{tl("Canaux", "Channels")}</CardTitle>
			</CardHeader>
			<CardContent className="space-y-3">
				{settings.channels.length > 0 ? (
					<ul className="divide-y rounded-md border">
						{settings.channels.map((channel) => (
							<li key={channel.id} className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm">
								<span>
									<Badge variant="outline">{CHANNEL_LABEL[channel.kind]()}</Badge>{" "}
									<span className="font-medium">{channel.label}</span>{" "}
									<span className="text-muted-foreground">{channel.target}</span>
								</span>
								<span className="flex gap-1">
									<Button type="button" size="sm" variant="outline" onClick={() => test(channel.id)}>
										{tl("Tester", "Test")}
									</Button>
									<Button
										type="button"
										size="sm"
										variant="ghost"
										onClick={async () => {
											await deleteAlertChannelFn({ data: { brandId, id: channel.id } });
											onChanged();
										}}
									>
										{tl("Supprimer", "Delete")}
									</Button>
								</span>
							</li>
						))}
					</ul>
				) : null}
				<div className="grid gap-2 md:grid-cols-[10rem_12rem_1fr_auto] md:items-end">
					<div className="grid gap-1.5">
						<Label htmlFor="channel-kind">{tl("Type", "Type")}</Label>
						<select
							id="channel-kind"
							className={SELECT_CLASS}
							value={kind}
							onChange={(e) => setKind(e.target.value as ChannelKind)}
						>
							{(Object.keys(CHANNEL_LABEL) as ChannelKind[]).map((k) => (
								<option key={k} value={k}>
									{CHANNEL_LABEL[k]()}
								</option>
							))}
						</select>
					</div>
					<div className="grid gap-1.5">
						<Label htmlFor="channel-label">{tl("Nom", "Name")}</Label>
						<Input id="channel-label" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} />
					</div>
					<div className="grid gap-1.5">
						<Label htmlFor="channel-target">{tl("Destination", "Destination")}</Label>
						<Input
							id="channel-target"
							value={target}
							maxLength={2000}
							placeholder={TARGET_HINT[kind]()}
							onChange={(e) => setTarget(e.target.value)}
						/>
					</div>
					<Button type="button" disabled={!target.trim()} onClick={add}>
						{tl("Ajouter", "Add")}
					</Button>
				</div>
				{secret ? (
					<div className="space-y-1 rounded-lg bg-muted/60 p-3 text-sm">
						<p className="font-medium">{tl("Clé de signature du webhook", "Webhook Signing Key")}</p>
						<p className="text-muted-foreground">
							{tl(
								"Copiez-la maintenant : elle ne sera plus affichée. Chaque envoi porte les en-têtes x-mentazia-timestamp et x-mentazia-signature = « sha256= » + HMAC-SHA256(clé, horodatage + « . » + corps). Refusez une signature de plus de 5 minutes.",
								"Copy it now: it won’t be shown again. Each request carries the x-mentazia-timestamp and x-mentazia-signature headers = “sha256=” + HMAC-SHA256(key, timestamp + “.” + body). Refuse a signature older than 5 minutes.",
							)}
						</p>
						<div className="flex items-center gap-2">
							<code className="break-all rounded bg-background px-2 py-1 text-xs">{secret}</code>
							<CopyButton value={secret} />
						</div>
					</div>
				) : null}
				<NoticeLine notice={notice} />
			</CardContent>
		</Card>
	);
}

function RuleEditor({
	brandId,
	settings,
	rule,
	defaultDropPoints,
	onChanged,
}: {
	brandId: string;
	settings: Settings;
	rule: Settings["rules"][number] | null;
	defaultDropPoints: number;
	onChanged: () => void;
}) {
	const [kind, setKind] = useState<RuleKind>(rule?.kind ?? "visibility-drop");
	const [threshold, setThreshold] = useState(rule?.threshold ?? defaultDropPoints);
	const [channelIds, setChannelIds] = useState<string[]>(rule?.channelIds ?? []);
	const [interval, setIntervalHours] = useState(rule?.minIntervalHours ?? DEFAULT_INTERVAL_HOURS);
	const [enabled, setEnabled] = useState(rule?.enabled ?? true);
	const [notice, setNotice] = useState<Notice>(null);
	const idBase = rule?.id ?? "new";
	const save = async () => {
		setNotice(null);
		try {
			await saveAlertRuleFn({
				data: {
					brandId,
					id: rule?.id,
					kind,
					threshold: kind === "visibility-drop" ? threshold : null,
					channelIds,
					minIntervalHours: interval,
					enabled,
				},
			});
			setNotice({ ok: true, text: tl("Règle enregistrée.", "Rule saved.") });
			onChanged();
		} catch (error) {
			setNotice({ ok: false, text: errorText(error) });
		}
	};
	return (
		<div className="space-y-2 rounded-md border p-3">
			<div className="flex flex-wrap items-end gap-3">
				<div className="grid gap-1.5">
					<Label htmlFor={`rule-kind-${idBase}`}>{tl("Déclencheur", "Trigger")}</Label>
					<select
						id={`rule-kind-${idBase}`}
						className={SELECT_CLASS}
						value={kind}
						disabled={Boolean(rule)}
						onChange={(e) => setKind(e.target.value as RuleKind)}
					>
						{RULE_KINDS.map((r) => (
							<option key={r.kind} value={r.kind}>
								{r.label()}
							</option>
						))}
					</select>
				</div>
				{kind === "visibility-drop" ? (
					<div className="grid gap-1.5">
						<Label htmlFor={`rule-threshold-${idBase}`}>{tl("Points", "Points")}</Label>
						<Input
							id={`rule-threshold-${idBase}`}
							type="number"
							min={1}
							max={100}
							className="w-24"
							value={threshold}
							onChange={(e) => setThreshold(Number(e.target.value))}
						/>
					</div>
				) : null}
				<div className="grid gap-1.5">
					<Label htmlFor={`rule-interval-${idBase}`}>
						{tl("Au plus une fois toutes les (h)", "At Most Once Every (h)")}
					</Label>
					<Input
						id={`rule-interval-${idBase}`}
						type="number"
						min={1}
						max={720}
						className="w-24"
						value={interval}
						onChange={(e) => setIntervalHours(Number(e.target.value))}
					/>
				</div>
				<div className="flex items-center gap-2">
					<Switch id={`rule-enabled-${idBase}`} checked={enabled} onCheckedChange={setEnabled} />
					<Label htmlFor={`rule-enabled-${idBase}`} className="font-normal">
						{tl("Active", "Enabled")}
					</Label>
				</div>
			</div>
			<p className="text-xs text-muted-foreground">{RULE_KINDS.find((r) => r.kind === kind)?.help()}</p>
			<fieldset className="flex flex-wrap gap-3">
				<legend className="sr-only">{tl("Canaux", "Channels")}</legend>
				{settings.channels.map((channel) => (
					<CheckRow
						key={channel.id}
						id={`rule-${idBase}-channel-${channel.id}`}
						checked={channelIds.includes(channel.id)}
						onToggle={() =>
							setChannelIds((ids) =>
								ids.includes(channel.id) ? ids.filter((x) => x !== channel.id) : [...ids, channel.id],
							)
						}
					>
						{channel.label}
					</CheckRow>
				))}
			</fieldset>
			<div className="flex gap-2">
				<Button type="button" size="sm" disabled={channelIds.length === 0} onClick={save}>
					{rule ? tl("Enregistrer", "Save") : tl("Ajouter la règle", "Add the Rule")}
				</Button>
				{rule ? (
					<Button
						type="button"
						size="sm"
						variant="ghost"
						onClick={async () => {
							await deleteAlertRuleFn({ data: { brandId, id: rule.id } });
							onChanged();
						}}
					>
						{tl("Supprimer", "Delete")}
					</Button>
				) : null}
			</div>
			<NoticeLine notice={notice} />
		</div>
	);
}

const STATUS_LABEL: Record<string, () => string> = {
	sent: () => tl("Envoyée", "Sent"),
	failed: () => tl("Échec", "Failed"),
	test: () => tl("Test", "Test"),
};

export function AlertsTab({ brandId }: { brandId: string }) {
	const queryClient = useQueryClient();
	const queryKey = ["lab-alerts", brandId];
	const { data, isPending, error } = useQuery({ queryKey, queryFn: () => getAlertsFn({ data: { brandId } }) });
	const refresh = () => void queryClient.invalidateQueries({ queryKey });

	if (isPending) return <Skeleton className="h-96 w-full" />;
	if (error) return <p className="text-sm text-destructive">{error.message}</p>;
	if (!data.canManage || !data.settings) {
		return (
			<AdminOnlyNote>
				{tl("Les alertes envoient des messages hors de Mentazia.", "Alerts send messages outside Mentazia.")}
			</AdminOnlyNote>
		);
	}
	const settings = data.settings;
	return (
		<div className="space-y-4">
			<Channels brandId={brandId} settings={settings} onChanged={refresh} />
			<Card>
				<CardHeader>
					<CardTitle className="text-base">{tl("Règles", "Rules")}</CardTitle>
				</CardHeader>
				<CardContent className="space-y-3">
					<p className="text-sm text-muted-foreground">
						{tl(
							"Vérifiées chaque heure. Un même constat n’est jamais envoyé deux fois au même canal, et plusieurs constats d’une règle partent en un seul message.",
							"Checked every hour. The same finding is never sent twice to the same channel, and several findings of a rule go out as one message.",
						)}
					</p>
					{settings.channels.length === 0 ? (
						<p className="text-sm text-muted-foreground">{tl("Ajoutez d’abord un canal.", "Add a channel first.")}</p>
					) : (
						<>
							{settings.rules.map((rule) => (
								<RuleEditor
									key={rule.id}
									brandId={brandId}
									settings={settings}
									rule={rule}
									defaultDropPoints={data.defaultDropPoints}
									onChanged={refresh}
								/>
							))}
							<RuleEditor
								key={`new-${settings.rules.length}`}
								brandId={brandId}
								settings={settings}
								rule={null}
								defaultDropPoints={data.defaultDropPoints}
								onChanged={refresh}
							/>
						</>
					)}
				</CardContent>
			</Card>
			<Card>
				<CardHeader>
					<CardTitle className="text-base">{tl("Journal", "Log")}</CardTitle>
				</CardHeader>
				<CardContent>
					{settings.events.length === 0 ? (
						<p className="text-sm text-muted-foreground">{tl("Aucune alerte envoyée.", "No alert sent.")}</p>
					) : (
						<table className="w-full text-sm">
							<thead className="text-left text-muted-foreground">
								<tr>
									<th className="py-1 pr-3 font-normal">{tl("Date", "Date")}</th>
									<th className="py-1 pr-3 font-normal">{tl("Statut", "Status")}</th>
									<th className="py-1 pr-3 font-normal">{tl("Canal", "Channel")}</th>
									<th className="py-1 font-normal">{tl("Alerte", "Alert")}</th>
								</tr>
							</thead>
							<tbody>
								{settings.events.map((event) => (
									<tr key={event.id} className="border-t align-top">
										<td className="py-1.5 pr-3 whitespace-nowrap">
											{new Date(event.createdAt).toLocaleString(intlLocale())}
										</td>
										<td className="py-1.5 pr-3">{STATUS_LABEL[event.status]?.() ?? event.status}</td>
										<td className="py-1.5 pr-3">
											{settings.channels.find((c) => c.id === event.channelId)?.label ?? "–"}
										</td>
										<td className="py-1.5">
											{event.title}
											{event.error ? <span className="block text-destructive">{event.error}</span> : null}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					)}
				</CardContent>
			</Card>
		</div>
	);
}
