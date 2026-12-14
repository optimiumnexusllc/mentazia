/**
 * The public site's interactive bits as plain markup: site-script.js brings them
 * to life with no React on the page, and without JavaScript they still show the
 * server's answer. Prices are rendered in every currency, one shown.
 */

import {
	CURRENCIES,
	CURRENCY_LABELS,
	type Currency,
	currencyHints,
	formatMoney,
	resolveCurrency,
} from "@workspace/config/currency";
import { getLocale } from "@workspace/i18n";
import { cn } from "@workspace/ui/lib/utils";
import { l } from "./layout";

/** The currency a page shows before the browser says more: the language's default, never the request's. */
export function siteCurrency(): Currency {
	return resolveCurrency({ locale: getLocale() });
}

export function siteMoney(amount: number, currency: Currency): string {
	return formatMoney(amount, currency, getLocale());
}

/** What the browser needs to pick the visitor's currency: their choice, time zone or language region. */
export function CurrencyHints() {
	return <span hidden data-currency-hints={JSON.stringify(currencyHints())} />;
}

/** One amount per currency; the page's default currency is the one shown. */
export function Price({
	render,
	className,
}: {
	render: (currency: Currency) => string;
	className?: (text: string) => string | undefined;
}) {
	const shown = siteCurrency();
	return (
		<>
			{CURRENCIES.map((currency) => {
				const text = render(currency);
				return (
					<span key={currency} data-price={currency} hidden={currency !== shown} className={className?.(text)}>
						{text}
					</span>
				);
			})}
		</>
	);
}

export function SiteCurrencyPicker({ className }: { className?: string }) {
	const shown = siteCurrency();
	return (
		<fieldset className={cn("inline-flex flex-wrap rounded-md border p-0.5 text-sm", className)}>
			<legend className="sr-only">{l({ fr: "Devise", en: "Currency" })}</legend>
			{CURRENCIES.map((currency) => (
				<button
					key={currency}
					type="button"
					data-currency-pick={currency}
					aria-pressed={currency === shown}
					className="cursor-pointer rounded px-2.5 py-1 text-muted-foreground hover:text-foreground aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:text-primary-foreground"
				>
					{CURRENCY_LABELS[currency]}
				</button>
			))}
		</fieldset>
	);
}
