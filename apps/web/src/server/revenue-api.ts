/** The AI revenue view as the public API states it: amounts in the reporting currency, plain fields. */

import type { RevenueView } from "@workspace/lib/revenue";

function bucket(value: { orders: number; revenue: { amount: number; unconverted: Record<string, number> } }) {
	return { orders: value.orders, revenue: value.revenue.amount, unconverted: value.revenue.unconverted };
}

function influence(view: RevenueView) {
	const value = view.influence;
	if (value.status !== "estimate") return { status: value.status, value: null, low: null, high: null, currency: null };
	return { status: value.status, ...value.period, currency: value.currency };
}

export function publicRevenue(brandId: string, view: RevenueView) {
	const { current, previous, sources } = view;
	return {
		brandId,
		currency: view.currency,
		period: { from: view.period.from, to: view.period.to, days: view.period.days },
		sources: {
			shopify: { connected: Boolean(sources.shopify.lastAt), lastDataAt: sources.shopify.lastAt },
			woocommerce: { connected: Boolean(sources.woocommerce.lastAt), lastDataAt: sources.woocommerce.lastAt },
			ga4: { connected: sources.ga4.status === "ok", lastDataAt: sources.ga4.lastAt },
		},
		lastClick: {
			...bucket(current.lastClick),
			averageOrderValue: current.lastClick.aov,
			previousOrders: previous.lastClick.orders,
			previousRevenue: previous.lastClick.revenue.amount,
		},
		firstTouch: bucket(current.firstTouch),
		assisted: bucket(current.assisted),
		storeShare:
			current.store && current.store.revenue.amount > 0
				? current.lastClick.revenue.amount / current.store.revenue.amount
				: null,
		byAssistant: view.funnel.map((row) => ({
			assistant: row.assistant,
			visibility: row.visibility,
			visits: row.visits,
			conversions: row.conversions,
			orders: row.orders,
			revenue: row.revenue.amount,
			averageOrderValue: row.aov,
		})),
		landingPages: view.landing.map((row) => ({
			path: row.path,
			visits: row.visits,
			orders: row.orders,
			revenue: row.revenue.amount,
		})),
		roi: {
			cost: view.roi.cost,
			roi: view.roi.current?.roi ?? null,
			basis: view.roi.current?.basis ?? null,
			missingMonths: view.roi.missingMonths,
		},
		estimates: { citationValue: view.citationValue.value, influence: influence(view) },
		deduplication: { duplicates: view.dedupe.duplicates, unmatchedGa4Orders: view.dedupe.unmatched.orders },
		rates: view.rates,
	};
}
