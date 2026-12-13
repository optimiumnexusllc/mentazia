/**
 * What only the customer knows (Google profile, reviews, Wikidata, social
 * profiles…): the kit asks rather than guesses, and its plan follows the answers.
 */

import { tl } from "@workspace/i18n";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select";
import { Textarea } from "@workspace/ui/components/textarea";
import { useState } from "react";
import { type Notice, NoticeLine } from "@/components/search-engines/ui-parts";
import { saveKitProfileFn } from "@/server/kit-fn";
import type { KitView } from "./types";

type Profile = KitView["profile"];
const BUSINESS_TYPES = ["local", "ecommerce", "saas", "services"] as const;
type BusinessType = (typeof BUSINESS_TYPES)[number];
const AUTO = "auto";

function businessLabel(type: BusinessType): string {
	const labels: Record<BusinessType, () => string> = {
		local: () => tl("Commerce ou service local", "Local shop or service"),
		ecommerce: () => tl("Boutique en ligne", "Online store"),
		saas: () => tl("Logiciel en ligne", "Online software"),
		services: () => tl("Services aux entreprises ou particuliers", "Services to businesses or individuals"),
	};
	return labels[type]();
}

function lines(value: string): string[] {
	return value
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
}

function numberOrUndefined(value: string): number | undefined {
	if (!value.trim()) return undefined;
	const parsed = Number(value.replace(",", "."));
	return Number.isFinite(parsed) ? parsed : undefined;
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
	return (
		<div className="space-y-1.5">
			<Label htmlFor={id}>{label}</Label>
			{children}
			{hint && (
				<p id={`${id}-hint`} className="text-xs text-muted-foreground">
					{hint}
				</p>
			)}
		</div>
	);
}

export function ProfileForm({
	brandId,
	profile,
	onSaved,
}: {
	brandId: string;
	profile: Profile;
	onSaved: () => Promise<void>;
}) {
	const [type, setType] = useState<string>(profile.businessType ?? AUTO);
	const [city, setCity] = useState(profile.city ?? "");
	const [gbpUrl, setGbpUrl] = useState(profile.gbpUrl ?? "");
	const [reviews, setReviews] = useState(profile.reviewCount === undefined ? "" : String(profile.reviewCount));
	const [rating, setRating] = useState(profile.ratingValue === undefined ? "" : String(profile.ratingValue));
	const [wikidataId, setWikidataId] = useState(profile.wikidataId ?? "");
	const [wikipediaUrl, setWikipediaUrl] = useState(profile.wikipediaUrl ?? "");
	const [social, setSocial] = useState((profile.socialProfiles ?? []).join("\n"));
	const [feedUrl, setFeedUrl] = useState(profile.productFeedUrl ?? "");
	const [listed, setListed] = useState((profile.listedOn ?? []).join("\n"));
	const [saving, setSaving] = useState(false);
	const [notice, setNotice] = useState<Notice>(null);
	const typeItems = {
		[AUTO]: tl("Déduit de vos faits", "Deduced from your facts"),
		...Object.fromEntries(BUSINESS_TYPES.map((value) => [value, businessLabel(value)])),
	};

	const save = async (event: React.FormEvent) => {
		event.preventDefault();
		setSaving(true);
		setNotice(null);
		try {
			await saveKitProfileFn({
				data: {
					brandId,
					profile: {
						...(type === AUTO ? {} : { businessType: type as BusinessType }),
						city,
						gbpUrl,
						reviewCount: numberOrUndefined(reviews),
						ratingValue: numberOrUndefined(rating),
						wikidataId,
						wikipediaUrl,
						socialProfiles: lines(social),
						productFeedUrl: feedUrl,
						listedOn: lines(listed),
					},
				},
			});
			setNotice({
				ok: true,
				text: tl(
					"Enregistré. Relancez l’analyse pour mettre le plan à jour.",
					"Saved. Run the analysis again to update the plan.",
				),
			});
			await onSaved();
		} catch (error) {
			setNotice({ ok: false, text: error instanceof Error ? error.message : String(error) });
		} finally {
			setSaving(false);
		}
	};

	return (
		<form onSubmit={save} className="max-w-3xl space-y-5">
			<p className="text-sm text-muted-foreground">
				{tl(
					"Mentazia ne peut pas voir ces informations dans vos données. Répondez à ce que vous savez : le plan n’invente rien et laisse le reste « à vérifier ».",
					"Mentazia can’t see this information in your data. Answer what you know: the plan invents nothing and leaves the rest “to check”.",
				)}
			</p>
			<div className="grid gap-4 sm:grid-cols-2">
				<Field id="kit-type" label={tl("Type d’activité", "Business Type")}>
					<Select items={typeItems} value={type} onValueChange={(value) => setType(value ?? AUTO)}>
						<SelectTrigger id="kit-type">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value={AUTO}>{tl("Déduit de vos faits", "Deduced from your facts")}</SelectItem>
							{BUSINESS_TYPES.map((value) => (
								<SelectItem key={value} value={value}>
									{businessLabel(value)}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</Field>
				<Field id="kit-city" label={tl("Ville principale", "Main City")}>
					<Input id="kit-city" value={city} onChange={(event) => setCity(event.target.value)} />
				</Field>
				<Field id="kit-gbp" label={tl("Lien de votre fiche Google Business Profile", "Google Business Profile Link")}>
					<Input
						id="kit-gbp"
						type="url"
						value={gbpUrl}
						onChange={(event) => setGbpUrl(event.target.value)}
						placeholder="https://g.page/…"
					/>
				</Field>
				<div className="grid grid-cols-2 gap-3">
					<Field id="kit-reviews" label={tl("Nombre d’avis Google", "Google Review Count")}>
						<Input
							id="kit-reviews"
							inputMode="numeric"
							value={reviews}
							onChange={(event) => setReviews(event.target.value)}
						/>
					</Field>
					<Field id="kit-rating" label={tl("Note moyenne", "Average Rating")}>
						<Input
							id="kit-rating"
							inputMode="decimal"
							value={rating}
							onChange={(event) => setRating(event.target.value)}
						/>
					</Field>
				</div>
				<Field
					id="kit-wikidata"
					label={tl("Identifiant Wikidata", "Wikidata ID")}
					hint={tl("Par exemple Q42.", "For example Q42.")}
				>
					<Input
						id="kit-wikidata"
						value={wikidataId}
						onChange={(event) => setWikidataId(event.target.value)}
						aria-describedby="kit-wikidata-hint"
					/>
				</Field>
				<Field id="kit-wikipedia" label={tl("Article Wikipédia", "Wikipedia Article")}>
					<Input
						id="kit-wikipedia"
						type="url"
						value={wikipediaUrl}
						onChange={(event) => setWikipediaUrl(event.target.value)}
					/>
				</Field>
				<Field id="kit-feed" label={tl("Adresse de votre flux produits", "Product Feed URL")}>
					<Input id="kit-feed" type="url" value={feedUrl} onChange={(event) => setFeedUrl(event.target.value)} />
				</Field>
			</div>
			<Field
				id="kit-social"
				label={tl("Profils officiels sur les réseaux", "Official Social Profiles")}
				hint={tl(
					"Une adresse par ligne (LinkedIn, Facebook, Instagram…).",
					"One address per line (LinkedIn, Facebook, Instagram…).",
				)}
			>
				<Textarea
					id="kit-social"
					rows={3}
					value={social}
					onChange={(event) => setSocial(event.target.value)}
					aria-describedby="kit-social-hint"
				/>
			</Field>
			<Field
				id="kit-listed"
				label={tl("Annuaires où vous êtes déjà inscrit", "Directories You’re Already Listed In")}
				hint={tl("Un site par ligne, par exemple bingplaces.com.", "One site per line, for example bingplaces.com.")}
			>
				<Textarea
					id="kit-listed"
					rows={3}
					value={listed}
					onChange={(event) => setListed(event.target.value)}
					aria-describedby="kit-listed-hint"
				/>
			</Field>
			<div className="flex items-center gap-3">
				<Button type="submit" disabled={saving}>
					{tl("Enregistrer", "Save")}
				</Button>
				<NoticeLine notice={notice} />
			</div>
		</form>
	);
}
