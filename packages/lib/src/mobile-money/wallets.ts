/**
 * The wallets a pawaPay account opens in one country, with their limits and
 * whether they are up right now, from the stored active configuration and
 * availability. Used to warn a customer before they leave for the payment page.
 */

import { mobileMoneyCurrency } from "@workspace/config/mobile-money";
import type { ProviderRow } from "./config-store";
import type { PawaPayAccount, PawaPayAvailability } from "./pawapay";

export interface WalletView {
	name: string;
	status: "OPERATIONAL" | "DELAYED" | "CLOSED" | null;
	minAmount: number | null;
	maxAmount: number | null;
}

export function walletsFor(row: Pick<ProviderRow, "accountConfig" | "availability">, country: string): WalletView[] {
	const account = row.accountConfig as PawaPayAccount | null;
	const availability = (row.availability as PawaPayAvailability[] | null) ?? [];
	const code = country.toUpperCase();
	const currency = mobileMoneyCurrency(code);
	const entry = account?.countries.find((candidate) => candidate.country === code);
	if (!entry || !currency) return [];
	return entry.wallets
		.filter((wallet) => wallet.currency === currency)
		.map((wallet) => {
			const live = availability.find((item) => item.alpha3 === entry.alpha3 && item.provider === wallet.provider);
			return {
				name: wallet.name,
				status: live?.status ?? wallet.status,
				minAmount: wallet.minAmount,
				maxAmount: wallet.maxAmount,
			};
		});
}

function withinLimits(wallet: WalletView, amount: number): boolean {
	return (
		(wallet.maxAmount === null || amount <= wallet.maxAmount) &&
		(wallet.minAmount === null || amount >= wallet.minAmount)
	);
}

/**
 * Why no wallet of the country can take this payment now, if none can: every one
 * is closed, or the amount is outside every open one's limits. With nothing known, the payment page decides.
 */
export function walletBlocker(wallets: WalletView[], amount: number): "wallets_closed" | "over_limit" | null {
	if (wallets.length === 0) return null;
	const open = wallets.filter((wallet) => wallet.status !== "CLOSED");
	if (open.length === 0) return "wallets_closed";
	return open.some((wallet) => withinLimits(wallet, amount)) ? null : "over_limit";
}
