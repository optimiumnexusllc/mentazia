import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { AGENCY_TOOLS_PLANS, PLAN_KEYS, PLANS } from "@workspace/config/plans";
import { intlLocale, tl } from "@workspace/i18n";
import { Alert, AlertDescription } from "@workspace/ui/components/alert";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Switch } from "@workspace/ui/components/switch";
import { useState } from "react";
import { useOrganization } from "@/hooks/use-organizations";
import { pageHead } from "@/lib/route-head";
import { getBrandingFn, saveBrandingFn } from "@/server/agency-fn";

function agencyToolsPlanNames(): string {
	const names = PLAN_KEYS.filter((key) => AGENCY_TOOLS_PLANS.has(key)).map((key) => PLANS[key].name);
	return new Intl.ListFormat(intlLocale(), { type: "conjunction" }).format(names);
}

const MAX_LOGO_BYTES = 300 * 1024;

export const Route = createFileRoute("/_authed/app/org/$org/settings/white-label")({
	staticData: { crumb: "Marque blanche" },
	loader: ({ context }) => getBrandingFn({ data: { organizationId: context.organization.id } }),
	head: pageHead({
		title: "Marque blanche",
		description: "Votre logo, vos couleurs et vos coordonnées sur les rapports clients.",
	}),
	component: WhiteLabelPage,
});

function readableOn(hex: string): string {
	const value = Number.parseInt(hex.slice(1), 16);
	const [r, g, b] = [(value >> 16) & 255, (value >> 8) & 255, value & 255];
	return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6 ? "#111827" : "#ffffff";
}

function WhiteLabelPage() {
	const settings = Route.useLoaderData();
	const organization = useOrganization();
	const router = useRouter();
	const [form, setForm] = useState({
		agencyName: settings.agencyName,
		logoDataUrl: settings.logoDataUrl,
		color: settings.color,
		website: settings.website,
		contactEmail: settings.contactEmail,
		footerNote: settings.footerNote,
		hidePoweredBy: settings.hidePoweredBy,
	});
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
	const disabled = !settings.allowed || !settings.canEdit;

	function update<K extends keyof typeof form>(key: K, value: (typeof form)[K]) {
		setForm((current) => ({ ...current, [key]: value }));
		setMessage(null);
	}

	function pickLogo(file: File | undefined) {
		if (!file) return;
		if (!["image/png", "image/jpeg"].includes(file.type) || file.size > MAX_LOGO_BYTES) {
			setMessage({
				kind: "error",
				text: tl(
					"Le logo doit être une image PNG ou JPEG de 300 Ko maximum.",
					"The logo must be a PNG or JPEG of 300 KB at most.",
				),
			});
			return;
		}
		const reader = new FileReader();
		reader.onload = () => update("logoDataUrl", String(reader.result));
		reader.readAsDataURL(file);
	}

	async function save(e: React.FormEvent) {
		e.preventDefault();
		setSaving(true);
		setMessage(null);
		try {
			await saveBrandingFn({ data: { organizationId: organization.id, ...form } });
			await router.invalidate();
			setMessage({
				kind: "ok",
				text: tl(
					"Enregistré. Vos prochains rapports porteront votre marque.",
					"Saved. Your next reports will carry your brand.",
				),
			});
		} catch (error) {
			setMessage({ kind: "error", text: error instanceof Error ? error.message : String(error) });
		} finally {
			setSaving(false);
		}
	}

	const onAccent = readableOn(form.color);

	return (
		<div className="max-w-3xl space-y-6">
			<div>
				<h1 className="text-3xl font-bold">Marque blanche</h1>
				<p className="mt-1 text-muted-foreground">
					Remettez à vos clients des rapports de visibilité IA à votre nom : votre logo, vos couleurs, vos coordonnées.
				</p>
			</div>

			{!settings.allowed && (
				<Alert>
					<AlertDescription className="flex flex-wrap items-center justify-between gap-3">
						<span>
							{tl(
								`La marque blanche est incluse dans les offres ${agencyToolsPlanNames()}.`,
								`White-label is included in the ${agencyToolsPlanNames()} plans.`,
							)}
						</span>
						<Link
							to="/app/org/$org/settings/billing"
							params={{ org: organization.slug }}
							className={buttonVariants({ size: "sm" })}
						>
							Voir les offres
						</Link>
					</AlertDescription>
				</Alert>
			)}
			{settings.allowed && !settings.canEdit && (
				<Alert>
					<AlertDescription>
						Seuls les administrateurs de l’organisation peuvent modifier ces réglages.
					</AlertDescription>
				</Alert>
			)}

			<Card className="overflow-hidden p-0">
				<div className="px-6 py-6" style={{ background: form.color, color: onAccent }}>
					{form.logoDataUrl ? (
						<span className="inline-block rounded bg-white p-2">
							<img src={form.logoDataUrl} alt="Logo" className="h-9 max-w-[160px] object-contain" />
						</span>
					) : (
						<p className="text-lg font-bold">{form.agencyName || "Mentazia"}</p>
					)}
					<p className="mt-4 text-xs font-semibold tracking-wide uppercase">Rapport de visibilité IA</p>
					<p className="text-2xl font-bold">Votre client</p>
				</div>
				<p className="px-6 pb-4 text-xs text-muted-foreground">
					{[form.agencyName || "Mentazia", form.website, form.contactEmail].filter(Boolean).join(" · ")}
					{!form.hidePoweredBy && " — Propulsé par Mentazia"}
				</p>
			</Card>

			<Card>
				<CardHeader>
					<CardTitle>Identité de l’agence</CardTitle>
					<CardDescription>Appliquée à tous les rapports PDF téléchargés dans cette organisation.</CardDescription>
				</CardHeader>
				<CardContent>
					<form onSubmit={save} className="space-y-5">
						<fieldset disabled={disabled} className="space-y-5">
							<div className="space-y-2">
								<Label htmlFor="agency-name">Nom de l’agence</Label>
								<Input
									id="agency-name"
									value={form.agencyName}
									maxLength={80}
									placeholder="Agence Lumière Digitale"
									onChange={(e) => update("agencyName", e.target.value)}
								/>
							</div>
							<div className="space-y-2">
								<Label htmlFor="agency-logo">Logo (PNG ou JPEG, 300 Ko max.)</Label>
								<div className="flex items-center gap-3">
									<Input
										id="agency-logo"
										type="file"
										accept="image/png,image/jpeg"
										onChange={(e) => pickLogo(e.target.files?.[0])}
									/>
									{form.logoDataUrl && (
										<Button type="button" variant="outline" size="sm" onClick={() => update("logoDataUrl", null)}>
											Retirer
										</Button>
									)}
								</div>
							</div>
							<div className="grid gap-5 sm:grid-cols-2">
								<div className="space-y-2">
									<Label htmlFor="agency-color">Couleur principale</Label>
									<div className="flex items-center gap-2">
										<input
											id="agency-color"
											type="color"
											value={form.color}
											onChange={(e) => update("color", e.target.value)}
											className="h-9 w-12 cursor-pointer rounded border"
										/>
										<Input value={form.color} maxLength={7} onChange={(e) => update("color", e.target.value)} />
									</div>
								</div>
								<div className="space-y-2">
									<Label htmlFor="agency-website">Site web</Label>
									<Input
										id="agency-website"
										value={form.website}
										maxLength={120}
										placeholder="lumiere-digitale.com"
										onChange={(e) => update("website", e.target.value)}
									/>
								</div>
								<div className="space-y-2">
									<Label htmlFor="agency-email">E-mail de contact</Label>
									<Input
										id="agency-email"
										type="email"
										value={form.contactEmail}
										maxLength={254}
										placeholder="bonjour@lumiere-digitale.com"
										onChange={(e) => update("contactEmail", e.target.value)}
									/>
								</div>
								<div className="space-y-2">
									<Label htmlFor="agency-footer">Mention en pied de rapport</Label>
									<Input
										id="agency-footer"
										value={form.footerNote}
										maxLength={200}
										placeholder="Document confidentiel"
										onChange={(e) => update("footerNote", e.target.value)}
									/>
								</div>
							</div>
							<div className="flex items-center justify-between gap-4">
								<Label htmlFor="hide-powered">Masquer « Propulsé par Mentazia »</Label>
								<Switch
									id="hide-powered"
									checked={form.hidePoweredBy}
									onCheckedChange={(value) => update("hidePoweredBy", value)}
								/>
							</div>
						</fieldset>
						<div className="flex items-center gap-3">
							<Button type="submit" disabled={disabled || saving || !/^#[0-9a-fA-F]{6}$/.test(form.color)}>
								{saving ? "Enregistrement…" : "Enregistrer"}
							</Button>
							{message && (
								<p className={message.kind === "ok" ? "text-sm text-emerald-700" : "text-sm text-destructive"}>
									{message.text}
								</p>
							)}
						</div>
					</form>
				</CardContent>
			</Card>
		</div>
	);
}
