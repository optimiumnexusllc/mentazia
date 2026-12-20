/** The public quote form of the GEO services page. */

import { IconCircleCheck, IconSend } from "@tabler/icons-react";
import { DELIVERABLE_KINDS, SERVICE_OFFERS } from "@workspace/config/geo-services";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Textarea } from "@workspace/ui/components/textarea";
import type { PublicQuoteResult } from "@/server/geo-services-public";
import type { PublicToolView } from "@/server/public-tools-fn";
import { l } from "../layout";
import { PAGES } from "../paths";
import { CaptchaField } from "./captcha-field";
import { ExpiredNotice } from "./expired-notice";
import { fieldValue } from "./form-error";

const DEFAULT_OFFER = "growth";
const DEFAULT_INTERESTS = ["page", "press", "listing"];

/**
 * Posts to the services page itself; the server records the request and sends the visitor back
 * with the outcome (server/public-tools.ts), so it works with no JavaScript.
 */
export function ServicesQuoteForm({
	outcome = null,
	captchaSiteKey = null,
}: {
	outcome?: PublicToolView<PublicQuoteResult> | null;
	captchaSiteKey?: string | null;
}) {
	const error = outcome?.error;
	const value = (name: string) => fieldValue(outcome?.values, name);
	const offer = value("offer") || DEFAULT_OFFER;
	const sentInterests = outcome?.values.interests;
	const interests = Array.isArray(sentInterests) ? sentInterests : DEFAULT_INTERESTS;
	const invalid = (field: string) => error?.field === field || undefined;
	const describedBy = error ? "q-error" : undefined;

	if (outcome?.result) {
		return (
			<div role="status" className="rounded-2xl border border-emerald-200 bg-emerald-50 p-8 text-center">
				<IconCircleCheck className="mx-auto size-10 text-emerald-600" aria-hidden />
				<h3 className="mt-3 text-xl font-bold">{l({ fr: "Demande envoyée", en: "Request sent" })}</h3>
				<p className="mt-2 text-muted-foreground">
					{l({
						fr: "Merci ! Un expert Mentazia vous répond sous 1 jour ouvré avec un premier diagnostic.",
						en: "Thank you! A Mentazia expert will answer within 1 business day with a first diagnosis.",
					})}
					{outcome.result.confirmed &&
						` ${l({ fr: "Un e-mail de confirmation vient de partir.", en: "A confirmation email is on its way." })}`}
				</p>
				<a href={l(PAGES.aiCheck)} className="mt-4 inline-block font-medium text-primary underline underline-offset-4">
					{l({ fr: "En attendant, faites le test IA gratuit", en: "Meanwhile, take the free AI check" })}
				</a>
			</div>
		);
	}

	return (
		<form
			method="post"
			action={`${l(PAGES.services)}#q-error`}
			data-pending
			className="space-y-5 rounded-2xl border bg-card p-6 shadow-sm sm:p-8"
		>
			<p className="text-sm text-muted-foreground">
				{l({ fr: "Les champs marqués d’un * sont obligatoires.", en: "Fields marked with * are required." })}
			</p>
			<fieldset className="space-y-2">
				<legend className="text-sm font-medium">{l({ fr: "Offre", en: "Offer" })}</legend>
				<div className="grid gap-2 sm:grid-cols-3">
					{SERVICE_OFFERS.map((item) => (
						<label
							key={item.id}
							className="flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm font-medium has-checked:border-primary has-checked:bg-primary/5"
						>
							<input
								type="radio"
								name="offer"
								value={item.id}
								className="accent-primary"
								defaultChecked={offer === item.id}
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
						name="contactName"
						aria-invalid={invalid("contactName")}
						aria-describedby={describedBy}
						required
						minLength={2}
						maxLength={120}
						autoComplete="name"
						defaultValue={value("contactName")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-company">{l({ fr: "Entreprise", en: "Company" })} *</Label>
					<Input
						id="q-company"
						name="company"
						aria-invalid={invalid("company")}
						aria-describedby={describedBy}
						required
						minLength={2}
						maxLength={160}
						autoComplete="organization"
						defaultValue={value("company")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-email">{l({ fr: "E-mail professionnel", en: "Work email" })} *</Label>
					<Input
						id="q-email"
						name="contactEmail"
						aria-invalid={invalid("contactEmail")}
						aria-describedby={describedBy}
						type="email"
						required
						maxLength={254}
						autoComplete="email"
						defaultValue={value("contactEmail")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-phone">{l({ fr: "Téléphone ou WhatsApp", en: "Phone or WhatsApp" })}</Label>
					<Input
						id="q-phone"
						name="contactPhone"
						type="tel"
						maxLength={40}
						autoComplete="tel"
						defaultValue={value("contactPhone")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-site">{l({ fr: "Site web", en: "Website" })}</Label>
					<Input
						id="q-site"
						name="website"
						type="url"
						maxLength={300}
						placeholder="https://"
						autoComplete="url"
						defaultValue={value("website")}
					/>
				</div>
				<div className="space-y-1.5">
					<Label htmlFor="q-country">{l({ fr: "Pays", en: "Country" })}</Label>
					<Input
						id="q-country"
						name="country"
						maxLength={80}
						autoComplete="country-name"
						defaultValue={value("country")}
					/>
				</div>
			</div>
			<fieldset className="space-y-2">
				<legend className="text-sm font-medium">{l({ fr: "Vos besoins", en: "Your needs" })}</legend>
				<div className="flex flex-wrap gap-2">
					{DELIVERABLE_KINDS.map((kind) => (
						<label
							key={kind.id}
							className="flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm has-checked:border-primary has-checked:bg-primary/5"
						>
							<input
								type="checkbox"
								name="interests"
								value={kind.id}
								className="accent-primary"
								defaultChecked={interests.includes(kind.id)}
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
					name="message"
					rows={4}
					maxLength={3000}
					placeholder={l({
						fr: "Ex. : être recommandé par les IA comme meilleure assurance auto à Dakar.",
						en: "E.g. be recommended by AI as the best car insurance in Dakar.",
					})}
					defaultValue={value("message")}
				/>
			</div>
			{/* Left empty by people; a bot filling it is ignored without telling it so. */}
			<div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
				<label htmlFor="q-hp">Ne pas remplir</label>
				<input id="q-hp" name="hp" tabIndex={-1} autoComplete="off" />
			</div>
			<CaptchaField siteKey={captchaSiteKey} />
			{outcome?.expired && <ExpiredNotice quote />}
			{error && (
				<p id="q-error" role="alert" tabIndex={-1} className="text-sm text-destructive">
					{error.message}
				</p>
			)}
			<Button type="submit" size="lg" data-pending-label={l({ fr: "Envoi…", en: "Sending…" })}>
				<IconSend />
				{l({ fr: "Recevoir mon diagnostic et ma proposition", en: "Get my diagnosis and proposal" })}
			</Button>
			<p role="status" className="sr-only" data-pending-status={l({ fr: "Envoi en cours…", en: "Sending…" })} />
			<p className="text-xs text-muted-foreground">
				{l({
					fr: "Gratuit et sans engagement. Vos informations servent uniquement à vous répondre.",
					en: "Free, no commitment. Your details are only used to answer you.",
				})}
			</p>
		</form>
	);
}
