/**
 * What a customer sees before (or besides) a mission: the action plan Mentazia
 * proposes from their own data, the three offers in their currency, and the
 * request form.
 */

import { IconBulb, IconCheck, IconSend } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { DELIVERABLE_KINDS, SERVICE_OFFERS, type ServiceOfferId } from "@workspace/config/geo-services";
import { tl } from "@workspace/i18n";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { Textarea } from "@workspace/ui/components/textarea";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useMemo, useState } from "react";
import { CurrencyPicker, money, usePreferredCurrency } from "@/components/currency";
import { kindLabel, lang } from "@/lib/geo-services-labels";
import type { PreferredCurrency } from "@/server/currency-fn";
import { getBrandServiceSuggestionsFn, requestBrandServicesFn } from "@/server/geo-services-fn";

export function SuggestedPlan({ brandId }: { brandId: string }) {
	const { data, isPending } = useQuery({
		queryKey: ["geo-services", "suggestions", brandId],
		queryFn: () => getBrandServiceSuggestionsFn({ data: { brandId } }),
		staleTime: 10 * 60_000,
	});
	return (
		<Card>
			<CardHeader>
				<CardTitle className="flex items-center gap-2">
					<IconBulb className="size-5 text-amber-500" aria-hidden />
					{tl("Le plan d’action que nous vous proposons", "The action plan we propose")}
				</CardTitle>
				<CardDescription>
					{tl(
						"Calculé à partir de vos données Mentazia : les sites que les IA citent pour vos concurrents, les questions où vous êtes absent et votre audit technique.",
						"Built from your Mentazia data: the sites AI cites for your competitors, the questions where you are missing, and your site audit.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent>
				{isPending ? (
					<Skeleton className="h-40 w-full" />
				) : !data || data.length === 0 ? (
					<p className="text-sm text-muted-foreground">
						{tl(
							"Pas encore assez de données : le plan apparaîtra après quelques jours de suivi. Vous pouvez déjà demander un accompagnement.",
							"Not enough data yet: the plan will appear after a few days of tracking. You can already ask for services.",
						)}
					</p>
				) : (
					<ol className="divide-y">
						{data.map((item, index) => (
							<li key={`${item.kind}-${item.target}-${item.title}`} className="flex gap-3 py-3">
								<span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">
									{index + 1}
								</span>
								<div className="min-w-0">
									<p className="font-medium">
										{item.title}{" "}
										<Badge variant="outline" className="ml-1 align-middle">
											{kindLabel(item.kind)}
										</Badge>
									</p>
									<p className="mt-0.5 text-sm text-muted-foreground">{item.brief}</p>
								</div>
							</li>
						))}
					</ol>
				)}
			</CardContent>
		</Card>
	);
}

export function OfferCards({
	selected,
	onSelect,
	initialCurrency,
	cta,
}: {
	selected: ServiceOfferId | null;
	onSelect: (offer: ServiceOfferId) => void;
	/** From the route loader, so the first render already shows the visitor's currency. */
	initialCurrency?: PreferredCurrency;
	/** A call to action under each offer, for the public site. */
	cta?: string;
}) {
	const { currency, choose } = usePreferredCurrency(initialCurrency);
	const locale = lang();
	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="text-sm text-muted-foreground">
					{tl(
						"Prix mensuels hors abonnement Mentazia, engagement minimum indiqué.",
						"Monthly prices on top of the Mentazia subscription, with the minimum commitment shown.",
					)}
				</p>
				<CurrencyPicker value={currency} onChange={choose} />
			</div>
			<div className="grid gap-4 lg:grid-cols-3">
				{SERVICE_OFFERS.map((offer) => (
					<button
						key={offer.id}
						type="button"
						aria-pressed={selected === offer.id}
						onClick={() => onSelect(offer.id)}
						className={cn(
							"flex flex-col rounded-xl border bg-card p-5 text-left transition hover:border-primary",
							selected === offer.id && "border-primary ring-2 ring-primary/30",
							offer.highlighted && selected !== offer.id && "border-primary/50",
						)}
					>
						<div className="flex items-center justify-between gap-2">
							<span className="text-lg font-semibold">{offer.name[locale]}</span>
							{offer.highlighted && <Badge>{tl("Le plus choisi", "Most chosen")}</Badge>}
						</div>
						<span className="mt-1 text-sm text-muted-foreground">{offer.tagline[locale]}</span>
						<span className="mt-4 text-2xl font-bold">
							{offer.monthly ? (
								<>
									{tl("dès ", "from ")}
									{money(offer.monthly[currency], currency)}
									<span className="text-sm font-normal text-muted-foreground"> {tl("/ mois", "/ month")}</span>
								</>
							) : (
								tl("Sur devis", "On quote")
							)}
						</span>
						<span className="text-xs text-muted-foreground">
							{tl(`Engagement ${offer.commitmentMonths} mois`, `${offer.commitmentMonths}-month commitment`)}
						</span>
						<ul className="mt-4 space-y-1.5 text-sm">
							{offer.includes.map((line) => (
								<li key={line.en} className="flex gap-2">
									<IconCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
									<span>{line[locale]}</span>
								</li>
							))}
						</ul>
						{cta && (
							<span className="mt-auto block pt-5">
								<span
									className={cn(
										"flex justify-center rounded-md px-4 py-2 text-sm font-medium",
										offer.highlighted ? "bg-primary text-primary-foreground" : "border",
									)}
								>
									{cta}
								</span>
							</span>
						)}
					</button>
				))}
			</div>
		</div>
	);
}

export function RequestForm({ brandId, onSent }: { brandId: string; onSent: () => Promise<void> }) {
	const [offer, setOffer] = useState<ServiceOfferId | null>("growth");
	const [interests, setInterests] = useState<string[]>([]);
	const [message, setMessage] = useState("");
	const [phone, setPhone] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const { data: suggestions } = useQuery({
		queryKey: ["geo-services", "suggestions", brandId],
		queryFn: () => getBrandServiceSuggestionsFn({ data: { brandId } }),
		staleTime: 10 * 60_000,
	});
	// Pre-tick what the proposed plan needs, once it is known.
	const suggestedKinds = useMemo(() => [...new Set((suggestions ?? []).map((item) => item.kind))], [suggestions]);
	useEffect(() => {
		if (suggestedKinds.length > 0) setInterests((current) => (current.length > 0 ? current : suggestedKinds));
	}, [suggestedKinds]);

	const toggle = (kind: string) =>
		setInterests((current) => (current.includes(kind) ? current.filter((item) => item !== kind) : [...current, kind]));

	const submit = async () => {
		if (!offer) return;
		setBusy(true);
		setError(null);
		try {
			await requestBrandServicesFn({ data: { brandId, offer, interests, message, contactPhone: phone } });
			await onSent();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Card>
			<CardHeader>
				<CardTitle>{tl("Demander un accompagnement", "Ask for services")}</CardTitle>
				<CardDescription>
					{tl(
						"Un expert vous répond sous 1 jour ouvré avec une proposition détaillée. Rien n’est facturé avant votre accord.",
						"An expert answers within 1 business day with a detailed proposal. Nothing is billed before you agree.",
					)}
				</CardDescription>
			</CardHeader>
			<CardContent className="space-y-6">
				<OfferCards selected={offer} onSelect={setOffer} />
				<fieldset className="space-y-2">
					<legend className="text-sm font-medium">{tl("Ce dont vous avez besoin", "What you need")}</legend>
					<div className="grid gap-2 sm:grid-cols-2">
						{DELIVERABLE_KINDS.map((kind) => (
							<label
								key={kind.id}
								className={cn(
									"flex cursor-pointer gap-3 rounded-lg border p-3 text-sm",
									interests.includes(kind.id) && "border-primary bg-primary/5",
								)}
							>
								<input
									type="checkbox"
									checked={interests.includes(kind.id)}
									onChange={() => toggle(kind.id)}
									className="mt-0.5 accent-primary"
								/>
								<span>
									<span className="block font-medium">{kind.label[lang()]}</span>
									<span className="text-muted-foreground">{kind.description[lang()]}</span>
								</span>
							</label>
						))}
					</div>
				</fieldset>
				<div className="grid gap-4 sm:grid-cols-[1fr_240px]">
					<div className="space-y-2">
						<Label htmlFor="services-message">{tl("Vos objectifs (facultatif)", "Your goals (optional)")}</Label>
						<Textarea
							id="services-message"
							rows={4}
							maxLength={3000}
							placeholder={tl(
								"Ex. : être recommandé par ChatGPT comme meilleure banque pour les PME à Abidjan d’ici 6 mois.",
								"E.g. be recommended by ChatGPT as the best bank for SMEs in Abidjan within 6 months.",
							)}
							value={message}
							onChange={(event) => setMessage(event.target.value)}
						/>
					</div>
					<div className="space-y-2">
						<Label htmlFor="services-phone">
							{tl("Téléphone ou WhatsApp (facultatif)", "Phone or WhatsApp (optional)")}
						</Label>
						<Input
							id="services-phone"
							type="tel"
							maxLength={40}
							value={phone}
							onChange={(event) => setPhone(event.target.value)}
						/>
					</div>
				</div>
				{error && (
					<p role="alert" className="text-sm text-destructive">
						{error}
					</p>
				)}
				<Button disabled={busy || !offer} onClick={submit}>
					<IconSend />
					{busy ? tl("Envoi…", "Sending…") : tl("Envoyer ma demande", "Send my request")}
				</Button>
			</CardContent>
		</Card>
	);
}
