/** The GEO services offers on the public site, as plain links to the quote form (no React needed). */

import { IconCheck } from "@tabler/icons-react";
import { SERVICE_OFFERS } from "@workspace/config/geo-services";
import { Badge } from "@workspace/ui/components/badge";
import { cn } from "@workspace/ui/lib/utils";
import { l } from "./layout";
import { CurrencyHints, Price, SiteCurrencyPicker, siteMoney } from "./site-widgets";

/** Each offer links to the quote form below; the site script also ticks that offer in it. */
export function PublicOfferCards({ cta }: { cta: string }) {
	return (
		<div className="space-y-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<p className="text-sm text-muted-foreground">
					{l({
						fr: "Prix mensuels hors abonnement Mentazia, engagement minimum indiqué.",
						en: "Monthly prices on top of the Mentazia subscription, with the minimum commitment shown.",
					})}
				</p>
				<SiteCurrencyPicker />
				<CurrencyHints />
			</div>
			<div className="grid gap-4 lg:grid-cols-3">
				{SERVICE_OFFERS.map((offer) => (
					<a
						key={offer.id}
						href="#devis"
						data-offer-pick={offer.id}
						className={cn(
							"flex flex-col rounded-xl border bg-card p-5 text-left transition hover:border-primary",
							offer.highlighted && "border-primary/50",
						)}
					>
						<span className="flex items-center justify-between gap-2">
							<span className="text-lg font-semibold">{l(offer.name)}</span>
							{offer.highlighted && <Badge>{l({ fr: "Le plus choisi", en: "Most chosen" })}</Badge>}
						</span>
						<span className="mt-1 text-sm text-muted-foreground">{l(offer.tagline)}</span>
						<span className="mt-4 text-2xl font-bold">
							{offer.monthly ? (
								<>
									{l({ fr: "dès ", en: "from " })}
									<Price render={(currency) => siteMoney(offer.monthly?.[currency] ?? 0, currency)} />
									<span className="text-sm font-normal text-muted-foreground">
										{" "}
										{l({ fr: "/ mois", en: "/ month" })}
									</span>
								</>
							) : (
								l({ fr: "Sur devis", en: "On quote" })
							)}
						</span>
						<span className="text-xs text-muted-foreground">
							{l({
								fr: `Engagement ${offer.commitmentMonths} mois`,
								en: `${offer.commitmentMonths}-month commitment`,
							})}
						</span>
						<ul className="mt-4 space-y-1.5 text-sm">
							{offer.includes.map((line) => (
								<li key={line.en} className="flex gap-2">
									<IconCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
									<span>{l(line)}</span>
								</li>
							))}
						</ul>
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
					</a>
				))}
			</div>
		</div>
	);
}
