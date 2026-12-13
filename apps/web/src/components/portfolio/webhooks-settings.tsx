import { tl } from "@workspace/i18n";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Checkbox } from "@workspace/ui/components/checkbox";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { useId, useState } from "react";
import { CopyField } from "@/components/copy-button";
import {
	createWebhookFn,
	deleteWebhookFn,
	redeliverWebhookFn,
	rotateWebhookSecretFn,
	testWebhookFn,
	updateWebhookFn,
	type WebhooksView,
} from "@/server/portfolio-fn";
import { BrandChecklist } from "./brand-checklist";
import { shortDate } from "./format";

const EVENT_LABEL: Record<string, () => string> = {
	"alert.created": () => tl("Nouvelle alerte (exactitude, robots, labo)", "New alert (accuracy, crawlers, lab)"),
	"report.ready": () => tl("Rapport client envoyé", "Client report sent"),
	"visibility.dropped": () =>
		tl("Chute de visibilité (10 points ou plus en une semaine)", "Visibility drop (10 points or more in a week)"),
	"prompt.won": () =>
		tl("Question gagnée (la marque y est de nouveau citée)", "Question won (the brand is named again)"),
	"prompt.lost": () =>
		tl("Question perdue (la marque n’y est plus citée)", "Question lost (the brand is no longer named)"),
	"kit.applied": () => tl("Élément du Kit GEO appliqué", "GEO Kit item applied"),
	ping: () => tl("Test", "Test"),
};

const STATUS_LABEL: Record<string, () => string> = {
	pending: () => tl("nouvel essai prévu", "retry scheduled"),
	succeeded: () => tl("livré", "delivered"),
	failed: () => tl("échec", "failed"),
	test: () => tl("test", "test"),
};

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function EventChecklist({
	events,
	value,
	onChange,
}: {
	events: readonly string[];
	value: string[];
	onChange: (next: string[]) => void;
}) {
	const id = useId();
	return (
		<fieldset className="space-y-2">
			<legend className="text-sm font-medium">{tl("Événements", "Events")}</legend>
			{events.map((event) => (
				<label key={event} htmlFor={`${id}-${event}`} className="flex items-start gap-2 text-sm">
					<Checkbox
						id={`${id}-${event}`}
						checked={value.includes(event)}
						onCheckedChange={(next) => onChange(next ? [...value, event] : value.filter((item) => item !== event))}
					/>
					<span>
						{EVENT_LABEL[event]?.() ?? event} <code className="text-xs text-muted-foreground">{event}</code>
					</span>
				</label>
			))}
		</fieldset>
	);
}

export function WebhooksSettings({
	organizationId,
	view,
	refresh,
}: {
	organizationId: string;
	view: WebhooksView;
	refresh: () => Promise<unknown>;
}) {
	const [label, setLabel] = useState("");
	const [url, setUrl] = useState("");
	const [events, setEvents] = useState<string[]>([...view.events]);
	const [allBrands, setAllBrands] = useState(true);
	const [brandIds, setBrandIds] = useState<string[]>([]);
	const [secret, setSecret] = useState<{ endpointId: string; value: string } | null>(null);
	const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
	const [busy, setBusy] = useState(false);
	const canEdit = view.allowed && view.canManage;

	async function act(work: () => Promise<unknown>, done?: string) {
		setBusy(true);
		setNotice(null);
		try {
			await work();
			await refresh();
			if (done) setNotice({ kind: "ok", text: done });
		} catch (error) {
			setNotice({ kind: "error", text: errorText(error) });
		} finally {
			setBusy(false);
		}
	}

	async function create(event: React.FormEvent) {
		event.preventDefault();
		await act(
			async () => {
				const created = await createWebhookFn({
					data: { organizationId, label, url, events, brandIds: allBrands ? [] : brandIds },
				});
				setSecret({ endpointId: created.endpoint.id, value: created.secret });
				setLabel("");
				setUrl("");
			},
			tl("Webhook ajouté.", "Webhook added."),
		);
	}

	async function test(endpointId: string) {
		await act(
			async () => {
				const result = await testWebhookFn({ data: { organizationId, endpointId } });
				if (!result.ok) throw new Error(tl(`Le test a échoué : ${result.error}`, `The test failed: ${result.error}`));
			},
			tl("Événement de test livré.", "Test event delivered."),
		);
	}

	return (
		<div className="space-y-6">
			{!view.allowed && (
				<Alert>
					<AlertDescription>
						{tl(
							"Les webhooks sont inclus dans les offres Pro, Business et Agency.",
							"Webhooks are included in the Pro, Business and Agency plans.",
						)}
					</AlertDescription>
				</Alert>
			)}
			{notice && (
				<Alert variant={notice.kind === "error" ? "destructive" : "default"} role="status">
					<AlertDescription>{notice.text}</AlertDescription>
				</Alert>
			)}
			{secret && (
				<Alert>
					<AlertDescription className="space-y-2">
						<p>
							{tl(
								"Clé de signature : copiez-la maintenant, elle ne sera plus affichée.",
								"Signing secret: copy it now, it won't be shown again.",
							)}
						</p>
						<CopyField value={secret.value} label={tl("Clé de signature", "Signing secret")} />
					</AlertDescription>
				</Alert>
			)}

			{canEdit && (
				<Card>
					<CardHeader>
						<CardTitle>{tl("Ajouter un webhook", "Add a Webhook")}</CardTitle>
						<CardDescription>
							{tl(
								"Une adresse https qui reçoit un POST JSON signé à chaque événement choisi.",
								"An https address that receives a signed JSON POST for each chosen event.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent>
						<form onSubmit={create} className="space-y-4">
							<div className="grid gap-4 sm:grid-cols-2">
								<div className="space-y-2">
									<Label htmlFor="webhook-label">{tl("Nom", "Name")}</Label>
									<Input
										id="webhook-label"
										value={label}
										onChange={(e) => setLabel(e.target.value)}
										placeholder="Zapier"
										maxLength={80}
									/>
								</div>
								<div className="space-y-2">
									<Label htmlFor="webhook-url">{tl("Adresse", "Address")}</Label>
									<Input
										id="webhook-url"
										type="url"
										value={url}
										onChange={(e) => setUrl(e.target.value)}
										placeholder="https://hooks.zapier.com/hooks/catch/…"
										required
									/>
								</div>
							</div>
							<EventChecklist events={view.events} value={events} onChange={setEvents} />
							<div className="space-y-2">
								<label htmlFor="webhook-all-brands" className="flex items-center gap-2 text-sm">
									<Checkbox
										id="webhook-all-brands"
										checked={allBrands}
										onCheckedChange={(next) => setAllBrands(Boolean(next))}
									/>
									{tl("Toutes les marques, y compris les futures", "Every brand, future ones included")}
								</label>
								{!allBrands && <BrandChecklist brands={view.brands} value={brandIds} onChange={setBrandIds} />}
							</div>
							<Button type="submit" disabled={busy || events.length === 0 || (!allBrands && brandIds.length === 0)}>
								{tl("Ajouter le webhook", "Add the Webhook")}
							</Button>
						</form>
					</CardContent>
				</Card>
			)}

			<section className="space-y-3" aria-labelledby="webhooks-list">
				<h2 id="webhooks-list" className="text-lg font-semibold">
					{tl("Webhooks", "Webhooks")}
				</h2>
				{view.endpoints.length === 0 ? (
					<p className="rounded-md border p-6 text-center text-sm text-muted-foreground">
						{tl("Aucun webhook pour l’instant.", "No webhook yet.")}
					</p>
				) : (
					<ul className="divide-y rounded-md border">
						{view.endpoints.map((endpoint) => (
							<li key={endpoint.id} className="space-y-2 p-4">
								<div className="flex flex-wrap items-center justify-between gap-3">
									<div className="min-w-0">
										<p className="font-medium">{endpoint.label || endpoint.url}</p>
										<p className="truncate text-sm text-muted-foreground">{endpoint.url}</p>
										<p className="text-xs text-muted-foreground">
											{tl("Clé", "Secret")} {endpoint.secretHint} ;{" "}
											{endpoint.events.map((event) => EVENT_LABEL[event]?.() ?? event).join(", ")}
										</p>
									</div>
									<Badge variant={endpoint.enabled ? "secondary" : "destructive"}>
										{endpoint.enabled ? tl("Actif", "Active") : tl("Désactivé", "Disabled")}
									</Badge>
								</div>
								{endpoint.disabledReason === "too-many-failures" && (
									<p className="text-sm text-destructive">
										{tl(
											`Désactivé le ${shortDate(endpoint.disabledAt)} après ${endpoint.consecutiveFailures} échecs de suite. Vérifiez l’adresse puis réactivez-le.`,
											`Disabled on ${shortDate(endpoint.disabledAt)} after ${endpoint.consecutiveFailures} failures in a row. Check the address, then turn it back on.`,
										)}
									</p>
								)}
								{view.canManage && (
									<div className="flex flex-wrap gap-2">
										<Button
											type="button"
											size="sm"
											variant="outline"
											disabled={busy || !view.allowed}
											onClick={() => test(endpoint.id)}
										>
											{tl("Envoyer un test", "Send a Test")}
										</Button>
										<Button
											type="button"
											size="sm"
											variant="outline"
											disabled={busy || !view.allowed}
											onClick={() =>
												act(() =>
													updateWebhookFn({
														data: { organizationId, endpointId: endpoint.id, enabled: !endpoint.enabled },
													}),
												)
											}
										>
											{endpoint.enabled ? tl("Désactiver", "Turn Off") : tl("Réactiver", "Turn On")}
										</Button>
										<Button
											type="button"
											size="sm"
											variant="outline"
											disabled={busy}
											onClick={() =>
												act(async () => {
													const rotated = await rotateWebhookSecretFn({
														data: { organizationId, endpointId: endpoint.id },
													});
													setSecret({ endpointId: endpoint.id, value: rotated.secret });
												})
											}
										>
											{tl("Nouvelle clé", "New Secret")}
										</Button>
										<Button
											type="button"
											size="sm"
											variant="outline"
											disabled={busy}
											onClick={() => {
												if (window.confirm(tl("Supprimer ce webhook ?", "Delete this webhook?"))) {
													void act(() => deleteWebhookFn({ data: { organizationId, endpointId: endpoint.id } }));
												}
											}}
										>
											{tl("Supprimer", "Delete")}
										</Button>
									</div>
								)}
							</li>
						))}
					</ul>
				)}
			</section>

			<section className="space-y-3" aria-labelledby="webhooks-log">
				<h2 id="webhooks-log" className="text-lg font-semibold">
					{tl("Journal des livraisons", "Delivery Log")}
				</h2>
				<p className="text-sm text-muted-foreground">
					{tl(
						"Un échec est réessayé après 1 min, 5 min, 30 min, 2 h, 6 h puis 12 h. Après 20 échecs de suite, le webhook est désactivé.",
						"A failure is retried after 1 min, 5 min, 30 min, 2 h, 6 h then 12 h. After 20 failures in a row, the webhook is turned off.",
					)}
				</p>
				{view.deliveries.length === 0 ? (
					<p className="text-sm text-muted-foreground">{tl("Rien d’envoyé pour l’instant.", "Nothing sent yet.")}</p>
				) : (
					<div className="overflow-x-auto rounded-md border">
						<table className="w-full text-left text-sm">
							<thead className="border-b bg-muted/40 text-xs text-muted-foreground">
								<tr>
									<th scope="col" className="p-2 font-medium">
										{tl("Date", "Date")}
									</th>
									<th scope="col" className="p-2 font-medium">
										{tl("Événement", "Event")}
									</th>
									<th scope="col" className="p-2 font-medium">
										{tl("État", "Status")}
									</th>
									<th scope="col" className="p-2 font-medium">
										{tl("Essais", "Attempts")}
									</th>
									<th scope="col" className="p-2 font-medium">
										{tl("Réponse", "Response")}
									</th>
									<th scope="col" className="p-2 font-medium">
										<span className="sr-only">{tl("Actions", "Actions")}</span>
									</th>
								</tr>
							</thead>
							<tbody>
								{view.deliveries.map((delivery) => (
									<tr key={delivery.id} className="border-b last:border-0">
										<td className="p-2 whitespace-nowrap">{shortDate(delivery.lastAttemptAt ?? delivery.createdAt)}</td>
										<td className="p-2">
											<code className="text-xs">{delivery.eventType}</code>
										</td>
										<td className="p-2">{STATUS_LABEL[delivery.status]?.() ?? delivery.status}</td>
										<td className="p-2 tabular-nums">{delivery.attempts}</td>
										<td className="max-w-64 truncate p-2 text-muted-foreground" title={delivery.lastError ?? undefined}>
											{delivery.lastError ?? (delivery.lastStatusCode ? `HTTP ${delivery.lastStatusCode}` : "—")}
										</td>
										<td className="p-2">
											{view.canManage && delivery.status === "failed" && delivery.eventType !== "ping" && (
												<Button
													type="button"
													size="sm"
													variant="outline"
													disabled={busy}
													onClick={() =>
														act(
															() => redeliverWebhookFn({ data: { organizationId, deliveryId: delivery.id } }),
															tl("Remis dans la file d’envoi.", "Queued again."),
														)
													}
												>
													{tl("Renvoyer", "Resend")}
												</Button>
											)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>
		</div>
	);
}
