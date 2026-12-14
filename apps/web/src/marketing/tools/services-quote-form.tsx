/** The public quote form of the GEO services page. */

import { IconCircleCheck, IconSend } from "@tabler/icons-react";
import { DELIVERABLE_KINDS, SERVICE_OFFERS, type ServiceOfferId } from "@workspace/config/geo-services";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Textarea } from "@workspace/ui/components/textarea";
import { cn } from "@workspace/ui/lib/utils";
import { type FormEvent, useState } from "react";
import { requestServicesQuoteFn } from "@/server/geo-services-fn";
import { l } from "../layout";
import { PAGES } from "../paths";
import { type FormError, formError } from "./form-error";

const QUOTE_FIELD_IDS: Record<string, string> = {
	contactName: "q-name",
	company: "q-company",
	contactEmail: "q-email",
	contactPhone: "q-phone",
	website: "q-site",
	country: "q-country",
	message: "q-message",
};

export function ServicesQuoteForm({
	offer,
	onOfferChange,
}: {
	offer: ServiceOfferId;
	onOfferChange: (offer: ServiceOfferId) => void;
}) {
	const [form, setForm] = useState({
		contactName: "",
		company: "",
		contactEmail: "",
		contactPhone: "",
		website: "",
		country: "",
		message: "",
		hp: "",
	});
	const [interests, setInterests] = useState<string[]>(["page", "press", "listing"]);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<FormError | null>(null);
	const [sent, setSent] = useState(false);
	const set = (key: keyof typeof form) => (event: { target: { value: string } }) =>
		setForm({ ...form, [key]: event.target.value });
	const toggle = (kind: string) =>
		setInterests((current) => (current.includes(kind) ? current.filter((item) => item !== kind) : [...current, kind]));

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		setBusy(true);
		setError(null);
		try {
			await requestServicesQuoteFn({ data: { ...form, offer, interests } });
			setSent(true);
		} catch (err) {
			const next = formError(
				err,
				l({ fr: "L’envoi a échoué. Réessayez ou écrivez-nous.", en: "Sending failed. Try again or email us." }),
			);
			setError(next);
			if (next.field) document.getElementById(QUOTE_FIELD_IDS[next.field] ?? "")?.focus();
		} finally {
			setBusy(false);
		}
	};

	if (sent) {
		return (
			<div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-8 text-center">
				<IconCircleCheck className="mx-auto size-10 text-emerald-600" aria-hidden />
				<h3 className="mt-3 text-xl font-bold">{l({ fr: "Demande envoyée", en: "Request sent" })}</h3>
				<p className="mt-2 text-muted-foreground">
					{l({
						fr: "Merci ! Un expert Mentazia vous répond sous 1 jour ouvré avec un premier diagnostic. Un e-mail de confirmation vient de partir.",
						en: "Thank you! A Mentazia expert will answer within 1 business day with a first diagnosis. A confirmation email is on its way.",
					})}
				</p>
				<a href={l(PAGES.aiCheck)} className="mt-4 inline-block font-medium text-primary underline underline-offset-4">
					{l({ fr: "En attendant, faites le test IA gratuit", en: "Meanwhile, take the free AI check" })}
				</a>
			</div>
		);
	}

	return (
		<form onSubmit={submit} aria-busy={busy} className="space-y-5 rounded-2xl border bg-card p-6 shadow-sm sm:p-8">
			<p className="text-sm text-muted-foreground">
				{l({ fr: "Les champs marqués d’un * sont obligatoires.", en: "Fields marked with * are required." })}
			</p>
			<fieldset className="space-y-2">
				<legend className="text-sm font-medium">{l({ fr: "Offre", en: "Offer" })}</legend>
				<div className="grid gap-2 sm:grid-cols-3">
					{SERVICE_OFFERS.map((item) => (
						<label
							key={item.id}
							className={cn(
								"flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm font-medium",
								offer === item.id && "border-primary bg-primary/5",
							)}
						>
							<input
								type="radio"
								name="offer"
								className="accent-primary"
								checked={offer === item.id}
								onChange={() => onOfferChange(item.id)}
							/>
							{l(item.name)}
						</label>
					))}
				</div>
			</fieldset>
			<div className="grid gap-4 sm:grid-cols-2">
				<div className="space-y-1.5">
					<Label htmlFor="q-name">{l({ fr: "Nom et prénom", en: "Full name" })} *</Label>
					<Input
						id="q-name"
						aria-invalid={error?.field === "contactName" || undefined}
						aria-describedby={error ? "q-error" : undefined}
						required
						minLength={2}
						maxLength={120}
						autoComplete="name"
						value={form.contactName}
						onChange={set("contactName")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-company">{l({ fr: "Entreprise", en: "Company" })} *</Label>
					<Input
						id="q-company"
						aria-invalid={error?.field === "company" || undefined}
						aria-describedby={error ? "q-error" : undefined}
						required
						minLength={2}
						maxLength={160}
						autoComplete="organization"
						value={form.company}
						onChange={set("company")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-email">{l({ fr: "E-mail professionnel", en: "Work email" })} *</Label>
					<Input
						id="q-email"
						aria-invalid={error?.field === "contactEmail" || undefined}
						aria-describedby={error ? "q-error" : undefined}
						type="email"
						required
						maxLength={254}
						autoComplete="email"
						value={form.contactEmail}
						onChange={set("contactEmail")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-phone">{l({ fr: "Téléphone ou WhatsApp", en: "Phone or WhatsApp" })}</Label>
					<Input
						id="q-phone"
						type="tel"
						maxLength={40}
						autoComplete="tel"
						value={form.contactPhone}
						onChange={set("contactPhone")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-site">{l({ fr: "Site web", en: "Website" })}</Label>
					<Input
						id="q-site"
						type="url"
						maxLength={300}
						placeholder="https://"
						autoComplete="url"
						value={form.website}
						onChange={set("website")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-country">{l({ fr: "Pays", en: "Country" })}</Label>
					<Input
						id="q-country"
						maxLength={80}
						autoComplete="country-name"
						value={form.country}
						onChange={set("country")}
					/>
				</div>
			</div>
			<fieldset className="space-y-2">
				<legend className="text-sm font-medium">{l({ fr: "Vos besoins", en: "Your needs" })}</legend>
				<div className="flex flex-wrap gap-2">
					{DELIVERABLE_KINDS.map((kind) => (
						<label
							key={kind.id}
							className={cn(
								"flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm",
								interests.includes(kind.id) && "border-primary bg-primary/5",
							)}
						>
							<input
								type="checkbox"
								className="accent-primary"
								checked={interests.includes(kind.id)}
								onChange={() => toggle(kind.id)}
							/>
							{l(kind.label)}
						</label>
					))}
				</div>
			</fieldset>
			<div className="space-y-1.5">
				<Label htmlFor="q-message">{l({ fr: "Vos objectifs", en: "Your goals" })}</Label>
				<Textarea
					id="q-message"
					rows={4}
					maxLength={3000}
					placeholder={l({
						fr: "Ex. : être recommandé par les IA comme meilleure assurance auto à Dakar.",
						en: "E.g. be recommended by AI as the best car insurance in Dakar.",
					})}
					value={form.message}
					onChange={set("message")}
				/>
			</div>
			{/* Left empty by people; a bot filling it is ignored without telling it so. */}
			<div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
				<label htmlFor="q-hp">Ne pas remplir</label>
				<input id="q-hp" tabIndex={-1} autoComplete="off" value={form.hp} onChange={set("hp")} />
			</div>
			{error && (
				<p id="q-error" role="alert" className="text-sm text-destructive">
					{error.message}
				</p>
			)}
			<Button type="submit" size="lg" disabled={busy}>
				<IconSend />
				{busy
					? l({ fr: "Envoi…", en: "Sending…" })
					: l({ fr: "Recevoir mon diagnostic et ma proposition", en: "Get my diagnosis and proposal" })}
			</Button>
			<p className="text-xs text-muted-foreground">
				{l({
					fr: "Gratuit et sans engagement. Vos informations servent uniquement à vous répondre.",
					en: "Free, no commitment. Your details are only used to answer you.",
				})}
			</p>
		</form>
	);
}
