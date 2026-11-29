import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { CURRENCY_COOKIE, type Currency, resolveCurrency } from "@workspace/config/currency";
import { getLocale } from "@workspace/i18n";

function cookie(header: string | null, name: string): string | null {
	if (!header) return null;
	for (const part of header.split(";")) {
		const [key, ...value] = part.trim().split("=");
		if (key === name) return decodeURIComponent(value.join("="));
	}
	return null;
}

export interface PreferredCurrency {
	currency: Currency;
	/** True when the visitor picked it, so the browser's time zone must not override it. */
	chosen: boolean;
}

/** The visitor's currency: their choice, else the country the edge reports, else their browser language. */
export const getPreferredCurrencyFn = createServerFn({ method: "GET" }).handler(
	async (): Promise<PreferredCurrency> => {
		const headers = getRequestHeaders();
		const chosen = cookie(headers.get("cookie"), CURRENCY_COOKIE);
		const currency = resolveCurrency({
			chosen,
			ipCountry: headers.get("cf-ipcountry"),
			acceptLanguage: headers.get("accept-language"),
			locale: getLocale(),
		});
		return { currency, chosen: currency === chosen };
	},
);
