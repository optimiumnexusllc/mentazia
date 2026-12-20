/**
 * /admin/maintenance — put the platform in maintenance mode, now or on a
 * schedule, with a custom message in French and English. Administrators keep
 * full access while it is on.
 */

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";
import { DEFAULT_MESSAGES, MAINTENANCE_MESSAGE_MAX } from "@workspace/lib/maintenance/state";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Switch } from "@workspace/ui/components/switch";
import { Textarea } from "@workspace/ui/components/textarea";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useState } from "react";
import { OrganizationErasureCard } from "@/components/admin/organization-erasure-card";
import { fromLocalInput, toLocalInput } from "@/lib/datetime-local";
import { pageHead } from "@/lib/route-head";
import {
	getMaintenanceAdminFn,
	type MaintenanceView,
	previewMaintenanceFn,
	saveMaintenanceFn,
} from "@/server/maintenance-fn";

export const Route = createFileRoute("/_authed/admin/maintenance")({
	staticData: { crumb: "Maintenance" },
	head: pageHead({
		title: "Maintenance",
		description: "Mettre la plateforme en maintenance avec un message personnalisé.",
	}),
	component: AdminMaintenance,
});

const QUERY_KEY = ["admin", "maintenance"];

interface Draft {
	enabled: boolean;
	scope: "app" | "all";
	messageFr: string;
	messageEn: string;
	/** datetime-local values, in the administrator's time zone. */
	startsAt: string;
	endsAt: string;
}

function draftFrom(view: MaintenanceView): Draft {
	return {
		enabled: view.enabled,
		scope: view.scope,
		messageFr: view.messageFr,
		messageEn: view.messageEn,
		startsAt: toLocalInput(view.startsAt),
		endsAt: toLocalInput(view.endsAt),
	};
}

function payload(draft: Draft) {
	return {
		enabled: draft.enabled,
		scope: draft.scope,
		messageFr: draft.messageFr,
		messageEn: draft.messageEn,
		startsAt: fromLocalInput(draft.startsAt),
		endsAt: fromLocalInput(draft.endsAt),
	};
}

function AdminMaintenance() {
	const { data, isPending, error } = useQuery({ queryKey: QUERY_KEY, queryFn: () => getMaintenanceAdminFn() });

	return (
		<div className="space-y-8">
			<div className="space-y-2">
				<h1 className="text-3xl font-bold tracking-tight">{tl("Maintenance", "Maintenance")}</h1>
				<p className="text-muted-foreground">
					{tl(
						"Fermez la plateforme le temps d’une mise à jour, tout de suite ou à une date prévue. Vos clients voient une page avec votre message ; les administrateurs gardent l’accès à tout.",
						"Close the platform during an update, right now or at a planned time. Your customers see a page with your message; administrators keep full access.",
					)}
				</p>
			</div>
			{isPending ? (
				<Skeleton className="h-96 w-full" />
			) : error ? (
				<p className="text-sm text-destructive">{error.message}</p>
			) : (
				<MaintenanceForm view={data} />
			)}
			<OrganizationErasureCard />
		</div>
	);
}

function StatusBadge({ view }: { view: MaintenanceView }) {
	if (view.active) {
		return (
			<Badge className="bg-amber-500 text-white hover:bg-amber-500">{tl("Maintenance active", "Maintenance on")}</Badge>
		);
	}
	if (view.startsAt && new Date(view.startsAt) > new Date()) {
		return <Badge variant="secondary">{tl("Maintenance programmée", "Maintenance scheduled")}</Badge>;
	}
	return <Badge variant="outline">{tl("Plateforme ouverte", "Platform open")}</Badge>;
}

function MaintenanceForm({ view }: { view: MaintenanceView }) {
	const queryClient = useQueryClient();
	const [draft, setDraft] = useState<Draft>(() => draftFrom(view));
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
	const [preview, setPreview] = useState<{ html: string; locale: "fr" | "en" } | null>(null);
	const dateLocale = getLocale() === "en" ? "en-GB" : "fr-FR";

	useEffect(() => setDraft(draftFrom(view)), [view]);

	const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
	const invalidRange =
		draft.startsAt !== "" && draft.endsAt !== "" && new Date(draft.endsAt) <= new Date(draft.startsAt);

	const save = async (next: Draft) => {
		setSaving(true);
		setMessage(null);
		try {
			const result = await saveMaintenanceFn({ data: payload(next) });
			await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
			await queryClient.invalidateQueries({ queryKey: ["maintenance-notice"] });
			setMessage({
				ok: true,
				text: result.active
					? tl(
							"Enregistré. La maintenance est active : vos clients voient la page de maintenance.",
							"Saved. Maintenance is on: your customers see the maintenance page.",
						)
					: tl("Enregistré. La plateforme est ouverte.", "Saved. The platform is open."),
			});
		} catch (err) {
			setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
		} finally {
			setSaving(false);
		}
	};

	const showPreview = async (locale: "fr" | "en") => {
		try {
			const html = await previewMaintenanceFn({ data: { settings: payload(draft), locale } });
			setPreview({ html, locale });
		} catch (err) {
			setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
		}
	};

	return (
		<div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
			<div className="space-y-6">
				<Card>
					<CardHeader className="flex flex-row items-start justify-between gap-4">
						<div className="space-y-1.5">
							<CardTitle>{tl("État", "Status")}</CardTitle>
							<CardDescription>
								{view.updatedAt
									? tl(
											`Modifié le ${new Date(view.updatedAt).toLocaleString(dateLocale)} par ${view.updatedBy || "—"}`,
											`Changed on ${new Date(view.updatedAt).toLocaleString(dateLocale)} by ${view.updatedBy || "—"}`,
										)
									: tl("Jamais activée.", "Never turned on.")}
							</CardDescription>
						</div>
						<StatusBadge view={view} />
					</CardHeader>
					<CardContent className="space-y-5">
						<div className="flex items-start justify-between gap-4 rounded-lg border p-4">
							<div className="space-y-1">
								<Label htmlFor="maintenance-now">{tl("Maintenance immédiate", "Maintenance now")}</Label>
								<p className="text-sm text-muted-foreground">
									{tl(
										"Active dès l’enregistrement, jusqu’à ce que vous la désactiviez.",
										"On as soon as you save, until you turn it off.",
									)}
								</p>
							</div>
							<Switch id="maintenance-now" checked={draft.enabled} onCheckedChange={(enabled) => update({ enabled })} />
						</div>

						<fieldset className="space-y-2">
							<legend className="text-sm font-medium">{tl("Ce qui est fermé", "What is closed")}</legend>
							<div className="grid gap-2 sm:grid-cols-2">
								{(
									[
										{
											value: "app",
											title: tl("L’application seulement", "The app only"),
											text: tl(
												"Le site vitrine, l’audit et le test IA gratuits restent en ligne.",
												"The public site, free audit and AI check stay online.",
											),
										},
										{
											value: "all",
											title: tl("Toute la plateforme", "The whole platform"),
											text: tl(
												"Le site vitrine affiche aussi la page de maintenance.",
												"The public site shows the maintenance page too.",
											),
										},
									] as const
								).map((option) => (
									<label
										key={option.value}
										className={cn(
											"flex cursor-pointer gap-3 rounded-lg border p-3 text-sm",
											draft.scope === option.value && "border-primary bg-primary/5",
										)}
									>
										<input
											type="radio"
											name="scope"
											value={option.value}
											checked={draft.scope === option.value}
											onChange={() => update({ scope: option.value })}
											className="mt-1 accent-primary"
										/>
										<span>
											<span className="block font-medium">{option.title}</span>
											<span className="text-muted-foreground">{option.text}</span>
										</span>
									</label>
								))}
							</div>
						</fieldset>
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>{tl("Message personnalisé", "Custom message")}</CardTitle>
						<CardDescription>
							{tl(
								"Affiché selon la langue du visiteur. Laissé vide, un message par défaut est utilisé.",
								"Shown in the visitor’s language. Left empty, a default message is used.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent className="space-y-4">
						{(
							[
								{ key: "messageFr", label: "Français", placeholder: DEFAULT_MESSAGES.fr },
								{ key: "messageEn", label: "English", placeholder: DEFAULT_MESSAGES.en },
							] as const
						).map((field) => (
							<div key={field.key} className="space-y-2">
								<div className="flex items-center justify-between">
									<Label htmlFor={field.key}>{field.label}</Label>
									<span className="text-xs text-muted-foreground">
										{draft[field.key].length}/{MAINTENANCE_MESSAGE_MAX}
									</span>
								</div>
								<Textarea
									id={field.key}
									rows={3}
									maxLength={MAINTENANCE_MESSAGE_MAX}
									placeholder={field.placeholder}
									value={draft[field.key]}
									onChange={(event) => update({ [field.key]: event.target.value })}
								/>
							</div>
						))}
						<div className="flex flex-wrap gap-2">
							<Button type="button" variant="outline" size="sm" onClick={() => showPreview("fr")}>
								{tl("Aperçu en français", "Preview in French")}
							</Button>
							<Button type="button" variant="outline" size="sm" onClick={() => showPreview("en")}>
								{tl("Aperçu en anglais", "Preview in English")}
							</Button>
						</div>
					</CardContent>
				</Card>

				<Card>
					<CardHeader>
						<CardTitle>{tl("Programmer", "Schedule")}</CardTitle>
						<CardDescription>
							{tl(
								"Facultatif. La maintenance s’active et se termine toute seule. Vos clients connectés voient un bandeau d’annonce 7 jours avant. La fin prévue s’affiche aussi sur la page de maintenance.",
								"Optional. Maintenance starts and ends on its own. Signed-in customers see an announcement banner 7 days before. The expected end also shows on the maintenance page.",
							)}
						</CardDescription>
					</CardHeader>
					<CardContent className="grid gap-4 sm:grid-cols-2">
						<div className="space-y-2">
							<Label htmlFor="starts-at">{tl("Début", "Start")}</Label>
							<Input
								id="starts-at"
								type="datetime-local"
								value={draft.startsAt}
								onChange={(event) => update({ startsAt: event.target.value })}
							/>
						</div>
						<div className="space-y-2">
							<Label htmlFor="ends-at">{tl("Fin prévue", "Expected end")}</Label>
							<Input
								id="ends-at"
								type="datetime-local"
								value={draft.endsAt}
								aria-invalid={invalidRange}
								onChange={(event) => update({ endsAt: event.target.value })}
							/>
						</div>
						{invalidRange && (
							<p className="text-sm text-destructive sm:col-span-2">
								{tl("La fin doit être après le début.", "The end must be after the start.")}
							</p>
						)}
						{(draft.startsAt || draft.endsAt) && (
							<button
								type="button"
								className="justify-self-start text-sm text-muted-foreground underline underline-offset-4 sm:col-span-2"
								onClick={() => update({ startsAt: "", endsAt: "" })}
							>
								{tl("Effacer les dates", "Clear the dates")}
							</button>
						)}
					</CardContent>
				</Card>

				<div className="flex flex-wrap items-center gap-3">
					<Button type="button" disabled={saving || invalidRange} onClick={() => save(draft)}>
						{saving ? tl("Enregistrement…", "Saving…") : tl("Enregistrer", "Save")}
					</Button>
					{view.active && (
						<Button
							type="button"
							variant="outline"
							disabled={saving}
							onClick={() => save({ ...draft, enabled: false, startsAt: "", endsAt: "" })}
						>
							{tl("Rouvrir la plateforme maintenant", "Reopen the platform now")}
						</Button>
					)}
					{message && (
						<p role="status" className={cn("text-sm", message.ok ? "text-emerald-700" : "text-destructive")}>
							{message.text}
						</p>
					)}
				</div>
			</div>

			<Card className="h-fit">
				<CardHeader>
					<CardTitle className="text-base">{tl("Ce qui reste accessible", "What stays available")}</CardTitle>
				</CardHeader>
				<CardContent>
					<ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
						<li>
							{tl(
								"Les administrateurs : tout, avec un bandeau de rappel",
								"Administrators: everything, with a reminder banner",
							)}
						</li>
						<li>{tl("La page de connexion", "The sign-in page")}</li>
						<li>{tl("Les paiements Stripe (webhooks)", "Stripe payments (webhooks)")}</li>
						<li>
							{tl("Les badges GEO affichés sur les sites de vos clients", "GEO badges shown on your customers’ sites")}
						</li>
						<li>{tl("Les liens de désinscription des e-mails", "Email unsubscribe links")}</li>
					</ul>
					<p className="mt-4 text-sm text-muted-foreground">
						{tl(
							"L’API répond « 503 maintenance » avec le message. Les moteurs de recherche reçoivent le même code et reviennent plus tard, sans perte de référencement.",
							"The API answers “503 maintenance” with the message. Search engines get the same code and come back later, with no loss of ranking.",
						)}
					</p>
				</CardContent>
			</Card>

			<Dialog open={preview !== null} onOpenChange={(open) => !open && setPreview(null)}>
				<DialogContent className="sm:max-w-4xl">
					<DialogHeader>
						<DialogTitle>{tl("Aperçu de la page de maintenance", "Maintenance page preview")}</DialogTitle>
						<DialogDescription>
							{preview?.locale === "en"
								? tl("Version anglaise.", "English version.")
								: tl("Version française.", "French version.")}
						</DialogDescription>
					</DialogHeader>
					{preview && (
						<iframe
							title={tl("Aperçu", "Preview")}
							srcDoc={preview.html}
							sandbox=""
							className="h-[70vh] w-full rounded-lg border"
						/>
					)}
				</DialogContent>
			</Dialog>
		</div>
	);
}
