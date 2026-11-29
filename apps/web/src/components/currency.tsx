import { useQuery } from "@tanstack/react-query";
import {
	CURRENCIES,
	CURRENCY_COOKIE,
	CURRENCY_LABELS,
	type Currency,
	currencyForTimezone,
	formatMoney,
} from "@workspace/config/currency";
import { getLocale, tl } from "@workspace/i18n";
import { cn } from "@workspace/ui/lib/utils";
import { useEffect, useState } from "react";
import { getPreferredCurrencyFn, type PreferredCurrency } from "@/server/currency-fn";

function saveChoice(currency: Currency) {
	// biome-ignore lint/suspicious/noDocumentCookie: the server reads this cookie to price pages and checkout.
	document.cookie = `${CURRENCY_COOKIE}=${currency}; path=/; max-age=31536000; samesite=lax`;
}

/**
 * The currency to show prices in. Starts from the server's answer (so the first
 * render matches), then, if the visitor never chose one, refines it from the
 * browser's time zone, which knows Abidjan from Paris when the language doesn't.
 */
export function usePreferredCurrency(initial?: PreferredCurrency) {
	const query = useQuery({
		queryKey: ["preferred-currency"],
		queryFn: () => getPreferredCurrencyFn(),
		initialData: initial,
		staleTime: Number.POSITIVE_INFINITY,
	});
	const [currency, setCurrency] = useState<Currency>(initial?.currency ?? query.data?.currency ?? "usd");

	useEffect(() => {
		if (!query.data) return;
		if (query.data.chosen) {
			setCurrency(query.data.currency);
			return;
		}
		const fromZone = currencyForTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone);
		setCurrency(fromZone ?? query.data.currency);
	}, [query.data]);

	const choose = (next: Currency) => {
		saveChoice(next);
		setCurrency(next);
	};
	return { currency, choose };
}

export function CurrencyPicker({
	value,
	onChange,
	className,
}: {
	value: Currency;
	onChange: (c: Currency) => void;
	className?: string;
}) {
	return (
		<fieldset className={cn("inline-flex flex-wrap rounded-md border p-0.5 text-sm", className)}>
			<legend className="sr-only">{tl("Devise", "Currency")}</legend>
			{CURRENCIES.map((currency) => (
				<button
					key={currency}
					type="button"
					aria-pressed={currency === value}
					onClick={() => onChange(currency)}
					className={cn(
						"cursor-pointer rounded px-2.5 py-1",
						currency === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground",
					)}
				>
					{CURRENCY_LABELS[currency]}
				</button>
			))}
		</fieldset>
	);
}

export function money(amount: number, currency: Currency): string {
	return formatMoney(amount, currency, getLocale());
}
