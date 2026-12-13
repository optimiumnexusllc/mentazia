import { describe, expect, it } from "vitest";
import fx from "./__fixtures__/revenue.json";
import { dedupeOrders, type StoredOrder, UNMATCHABLE_PREFIX } from "./dedupe";
import { parseEcbXml, RateBook } from "./fx";
import { ga4Sales, saleRecord } from "./ga4-revenue";
import { estimateInfluence, fullWeeks } from "./influence";
import { citationValue, computeRoi, periodCost, periodRevenue } from "./model";
import { journeyTouches, orderHash, shopifyOrderDraft, withKeys, wooOrderDraft } from "./orders";
import { previousMonth } from "./report";
import { parseShopifyDelivery, shopDomain, shopifyHmac, verifyShopifyHmac } from "./shopify";
import { rateWindowStart, split } from "./view";

const BRAND = "brand-1";
const { shopify, money } = fx;
const TWO = fx.two;

describe("Shopify webhook signature", () => {
	const secret = shopify.secret;
	const raw = Buffer.from(JSON.stringify(shopify.order));

	it("accepts the signature of the exact bytes received", () => {
		expect(verifyShopifyHmac(raw, shopifyHmac(raw, secret), secret)).toBe(true);
	});

	it("refuses a body changed after signing, even by re-serializing the same JSON", () => {
		const signature = shopifyHmac(raw, secret);
		const reformatted = Buffer.from(JSON.stringify(shopify.order, null, 1));
		expect(verifyShopifyHmac(reformatted, signature, secret)).toBe(false);
		expect(verifyShopifyHmac(Buffer.from(`${raw} `), signature, secret)).toBe(false);
	});

	it("refuses another secret, a missing header and a malformed one", () => {
		expect(verifyShopifyHmac(raw, shopifyHmac(raw, "other-secret"), secret)).toBe(false);
		expect(verifyShopifyHmac(raw, null, secret)).toBe(false);
		expect(verifyShopifyHmac(raw, "not-base64!", secret)).toBe(false);
		expect(verifyShopifyHmac(raw, shopifyHmac(raw, secret), "")).toBe(false);
	});

	it("only takes a myshopify.com store domain", () => {
		expect(shopDomain("Acme-Shop.myshopify.com")).toBe("acme-shop.myshopify.com");
		expect(shopDomain("evil.example.com")).toBeNull();
		expect(shopDomain("a.b.myshopify.com")).toBeNull();
		expect(shopDomain(null)).toBeNull();
	});
});

describe("Shopify orders", () => {
	it("attributes an order to the assistant that referred its visit, with its landing page and no query", () => {
		const draft = shopifyOrderDraft(shopify.order);
		expect(draft).toMatchObject({
			source: "shopify",
			currency: "XOF",
			amount: shopify.order.total_price === "45000.00" ? money.order : 0,
			status: "paid",
			last: { assistant: "chatgpt", evidence: "referrer", landingPath: "/products/sac" },
		});
		expect(draft?.aliases).toEqual(["#1001", "1001"]);
	});

	it("falls back on utm_source, then on the sales channel's name", () => {
		const byUtm = shopifyOrderDraft({ ...shopify.order, referring_site: "", landing_site: "/p?utm_source=perplexity" });
		expect(byUtm?.last).toMatchObject({ assistant: "perplexity", evidence: "utm" });
		const byChannel = shopifyOrderDraft({
			...shopify.order,
			referring_site: null,
			landing_site: null,
			source_name: "chatgpt",
		});
		expect(byChannel?.last).toMatchObject({ assistant: "chatgpt", evidence: "source-name" });
		const direct = shopifyOrderDraft({
			...shopify.order,
			referring_site: "https://www.google.com/",
			landing_site: "/",
		});
		expect(direct?.last.assistant).toBeNull();
	});

	it("keeps test, cancelled and refunded orders apart from paid ones", () => {
		expect(shopifyOrderDraft({ ...shopify.order, test: true })?.status).toBe("test");
		expect(shopifyOrderDraft({ ...shopify.order, cancelled_at: "2026-12-02T10:00:00Z" })?.status).toBe("cancelled");
		expect(shopifyOrderDraft({ ...shopify.order, financial_status: "refunded" })?.status).toBe("refunded");
		expect(shopifyOrderDraft({ ...shopify.order, financial_status: "pending" })?.status).toBe("pending");
	});

	it("reads successful refund transactions once each, whichever topic carries them", () => {
		const delivery = parseShopifyDelivery("refunds/create", shopify.refund);
		expect(delivery.kind).toBe("refund");
		if (delivery.kind !== "refund") return;
		expect(delivery.orderId).toBe(String(shopify.order.id));
		expect(delivery.refunds.map((r) => r.amount)).toEqual([money.refund]);
		const updated = shopifyOrderDraft({ ...shopify.order, refunds: [shopify.refund] });
		expect(updated?.refunds.map((r) => r.refundKey)).toEqual(delivery.refunds.map((r) => r.refundKey));
	});

	it("ignores other topics and payloads that are not orders", () => {
		expect(parseShopifyDelivery("products/create", shopify.order).kind).toBe("ignored");
		expect(parseShopifyDelivery("orders/create", { id: 1 }).kind).toBe("ignored");
	});

	it("prefers Shopify's customer journey when it is ready, for first and last visit", () => {
		expect(journeyTouches({ ready: false })).toBeNull();
		const touches = journeyTouches(shopify.journey);
		expect(touches?.first).toMatchObject({ assistant: "gemini", evidence: "journey", landingPath: "/blog/guide" });
		expect(touches?.last.assistant).toBeNull();
		const draft = shopifyOrderDraft({ ...shopify.order, referring_site: null, landing_site: "/" }, touches);
		expect(draft?.first?.assistant).toBe("gemini");
		expect(draft?.last.assistant).toBeNull();
	});

	it("stores ids only as hashes scoped to the brand, under every alias", () => {
		const draft = shopifyOrderDraft(shopify.order);
		if (!draft) throw new Error("draft");
		const record = withKeys(BRAND, draft);
		expect(record.orderKey).toBe(orderHash(BRAND, shopify.order.id));
		expect(record.matchKeys).toContain(orderHash(BRAND, "1001"));
		expect(orderHash(BRAND, "#1001")).toBe(orderHash(BRAND, "1001"));
		expect(orderHash("brand-2", "1001")).not.toBe(orderHash(BRAND, "1001"));
		expect(JSON.stringify(record)).not.toContain(String(shopify.order.id));
	});
});

describe("WooCommerce orders", () => {
	it("attributes last and first visit, and keeps the refunded total as one refund", () => {
		const draft = wooOrderDraft(fx.woo);
		expect(draft).toMatchObject({
			source: "woocommerce",
			status: "paid",
			last: { assistant: "perplexity", evidence: "woo", landingPath: "/offre" },
			first: { assistant: "chatgpt" },
			refunds: [{ refundKey: "total", amount: fx.woo.refunded }],
		});
	});

	it("counts a fully refunded order as refunded", () => {
		expect(wooOrderDraft({ ...fx.woo, refunded: fx.woo.total })?.status).toBe("refunded");
		expect(wooOrderDraft({ ...fx.woo, status: "failed" })?.status).toBe("cancelled");
	});

	it("waits for an on-hold order's payment before counting it", () => {
		expect(wooOrderDraft({ ...fx.woo, status: "on-hold" })?.status).toBe("pending");
		expect(wooOrderDraft({ ...fx.woo, status: "completed" })?.status).toBe("paid");
	});
});

const order = (overrides: Partial<StoredOrder>): StoredOrder => ({
	id: overrides.orderKey ?? "x",
	source: "shopify",
	orderKey: "k",
	matchKeys: [overrides.orderKey ?? "k"],
	occurredAt: new Date(fx.day),
	currency: "EUR",
	amount: money.order,
	status: "paid",
	lastAssistant: null,
	firstAssistant: null,
	landingPath: null,
	evidence: null,
	refunds: [],
	...overrides,
});

describe("deduplication", () => {
	it("keeps a sale seen by Shopify and GA4 once, from the store, with GA4's attribution filling the gap", () => {
		const store = order({ orderKey: "a", matchKeys: ["a", "a-name"] });
		const ga4 = order({
			source: "ga4",
			orderKey: "a-name",
			matchKeys: ["a-name"],
			lastAssistant: "claude",
			evidence: "ga4-session",
		});
		const result = dedupeOrders([ga4, store], { storeConnected: true });
		expect(result.orders).toHaveLength(1);
		expect(result.duplicates).toBe(1);
		expect(result.orders[0]).toMatchObject({ source: "shopify", lastAssistant: "claude", alsoIn: ["ga4"] });
	});

	it("leaves GA4 sales without a transaction id out while a store is connected, and counts them otherwise", () => {
		const aggregate = order({
			source: "ga4",
			orderKey: `${UNMATCHABLE_PREFIX}z`,
			matchKeys: [`${UNMATCHABLE_PREFIX}z`],
		});
		expect(dedupeOrders([aggregate], { storeConnected: true })).toMatchObject({ orders: [], unmatched: [aggregate] });
		expect(dedupeOrders([aggregate], { storeConnected: false }).orders).toHaveLength(1);
	});

	it("never merges different orders", () => {
		const result = dedupeOrders([order({ orderKey: "a" }), order({ orderKey: "b", source: "woocommerce" })], {
			storeConnected: true,
		});
		expect(result.orders).toHaveLength(TWO);
	});
});

describe("currencies", () => {
	const book = new RateBook(parseEcbXml(fx.ecbXml), [fx.manual]);

	it("converts CFA francs at the fixed parity, without any configured source", () => {
		const converted = new RateBook().convert(money.cfa, "XOF", "EUR", fx.day);
		expect(converted?.amount).toBeCloseTo(money.cfaInEur, money.digits);
		expect(converted?.rates[0]).toMatchObject({ source: "fixed:BCEAO" });
	});

	it("keeps an amount in its currency when no rate is known", () => {
		expect(new RateBook().convert(money.order, "MAD", "EUR", fx.day)).toBeNull();
		expect(new RateBook().convert(money.order, "USD", "EUR", fx.day)).toBeNull();
	});

	it("uses the latest ECB rate on or before the day, never a later one nor a stale one", () => {
		expect(book.convert(money.ecbUsd, "USD", "EUR", fx.day)?.amount).toBeCloseTo(1, money.digits);
		expect(book.convert(1, "USD", "EUR", fx.dayBeforeRates)).toBeNull();
		expect(book.convert(1, "USD", "EUR", fx.dayLongAfter)).toBeNull();
	});

	it("uses a brand's manual rate, both ways, and dates it", () => {
		const madToEur = book.convert(fx.manual.rate, "MAD", "EUR", fx.day);
		expect(madToEur?.amount).toBeCloseTo(1, money.digits);
		expect(madToEur?.rates[0]).toMatchObject({ source: "manual", day: fx.manual.day });
		expect(book.convert(1, "MAD", "XOF", fx.day)?.amount).toBeCloseTo(money.madInXof, 1);
	});

	it("never adds up currencies it cannot convert", () => {
		const revenue = periodRevenue(
			dedupeOrders(
				[
					order({ orderKey: "a", lastAssistant: "chatgpt", currency: "EUR" }),
					order({ orderKey: "b", lastAssistant: "chatgpt", currency: "NGN" }),
				],
				{ storeConnected: true },
			).orders,
			"EUR",
			new RateBook(),
		);
		expect(revenue.lastClick.revenue).toEqual({ amount: money.order, unconverted: { NGN: money.order } });
		expect(revenue.lastClick.orders).toBe(TWO);
		expect(revenue.lastClick.aov).toBe(money.order);
	});
});

describe("revenue of a period", () => {
	const orders = dedupeOrders(
		[
			order({
				orderKey: "a",
				lastAssistant: "chatgpt",
				landingPath: "/p",
				refunds: [{ amount: money.refund, currency: null }],
			}),
			order({ orderKey: "b", lastAssistant: null, firstAssistant: "gemini" }),
			order({ orderKey: "c", lastAssistant: "perplexity", firstAssistant: "chatgpt", landingPath: "/p" }),
			order({ orderKey: "d", lastAssistant: "chatgpt", status: "pending" }),
			order({ orderKey: "e", lastAssistant: "chatgpt", status: "cancelled" }),
			order({
				orderKey: "f",
				lastAssistant: "chatgpt",
				status: "refunded",
				refunds: [{ amount: money.order, currency: "EUR" }],
			}),
		],
		{ storeConnected: true },
	).orders;
	const revenue = periodRevenue(orders, "EUR", new RateBook());

	it("counts paid orders net of refunds, by last AI click, and leaves pending and cancelled ones out", () => {
		expect(revenue.lastClick.orders).toBe(money.lastClickOrders);
		expect(revenue.lastClick.revenue.amount).toBe(money.order * TWO - money.refund);
		expect(revenue.refunds.amount).toBe(money.order + money.refund);
		expect(revenue.byAssistant.map((row) => row.assistant)).toEqual(["perplexity", "chatgpt"]);
	});

	it("separates first AI contact and sales AI started but another channel closed", () => {
		expect(revenue.firstTouch.orders).toBe(TWO);
		expect(revenue.assisted.orders).toBe(1);
		expect(revenue.store?.orders).toBe(money.storeOrders);
	});

	it("measures the share of store sales from AI on store orders only", () => {
		const withGa4Only = dedupeOrders(
			[
				order({ orderKey: "s1", lastAssistant: "chatgpt" }),
				order({ orderKey: "s2" }),
				order({ orderKey: "g1", source: "ga4", lastAssistant: "chatgpt" }),
				order({ orderKey: "g2", source: "ga4", lastAssistant: "gemini" }),
			],
			{ storeConnected: true },
		).orders;
		const result = periodRevenue(withGa4Only, "EUR", new RateBook());
		expect(result.lastClick.orders).toBe(TWO + 1);
		expect(result.storeShare).toBe(1 / TWO);
		expect(periodRevenue([], "EUR", new RateBook()).storeShare).toBeNull();
	});

	it("groups by landing page", () => {
		expect(revenue.byLanding[0]).toMatchObject({ path: "/p", orders: TWO, assistants: ["chatgpt", "perplexity"] });
	});
});

describe("ROI", () => {
	it("prorates monthly costs to the period and names the months without a cost", () => {
		const cost = periodCost(
			[{ month: "2026-11", total: money.monthCost }],
			new Date(fx.periodFrom),
			new Date(fx.periodTo),
		);
		expect(cost.amount).toBeCloseTo(money.proratedCost, money.digits);
		expect(cost.missing).toEqual(["2026-12"]);
	});

	it("computes the return on revenue or, when given, on gross margin", () => {
		expect(computeRoi(money.order, money.monthCost, null)).toMatchObject({ basis: "revenue", roi: money.roiRevenue });
		expect(computeRoi(money.order, money.monthCost, money.margin)).toMatchObject({
			basis: "margin",
			roi: money.roiMargin,
		});
		expect(computeRoi(money.order, 0, null)).toBeNull();
	});

	it("only estimates a citation's value with enough cited answers", () => {
		expect(citationValue(money.order, 1)).toBeNull();
		expect(citationValue(money.order, money.mentions)).toBe(money.order / money.mentions);
	});
});

const WEEK_MS = 7 * 86_400_000;
const mondayAfter = (start: string, k: number) =>
	new Date(Date.parse(`${start}T00:00:00Z`) + k * WEEK_MS).toISOString().slice(0, fx.dayLength);

describe("AI influence estimate", () => {
	const weeks = (count: number, revenue: (k: number, v: number) => number) =>
		Array.from({ length: count }, (_, k) => {
			const visibility = fx.influence.visibility[k % fx.influence.visibility.length];
			return { week: mondayAfter(fx.influence.firstMonday, k), visibility, revenue: revenue(k, visibility) };
		});

	it("needs twelve weeks", () => {
		expect(
			estimateInfluence(
				weeks(fx.influence.short, () => 1),
				fx.influence.periodVisibility,
				1,
			),
		).toMatchObject({
			status: "insufficient",
			reason: "weeks",
		});
	});

	it("finds a clear association with visibility even under a shared upward trend", () => {
		const { base, perPoint, trend } = fx.influence;
		const result = estimateInfluence(
			weeks(fx.influence.long, (k, v) => base + perPoint * v * fx.influence.points + trend * k + (k % TWO)),
			fx.influence.periodVisibility,
			1,
		);
		expect(result.status).toBe("estimate");
		if (result.status !== "estimate") return;
		expect(result.perPoint.value).toBeCloseTo(perPoint, 0);
		expect(result.perPoint.low).toBeGreaterThan(0);
	});

	it("reads the trend from the weeks' dates, so a missing week does not bend it", () => {
		const { base, perPoint, trend } = fx.influence;
		const all = weeks(fx.influence.long + TWO, (k, v) => base + perPoint * v * fx.influence.points + trend * k);
		const withGaps = all.filter((_, k) => !fx.influence.missingWeeks.includes(k));
		const result = estimateInfluence(withGaps, fx.influence.periodVisibility, 1);
		expect(result.status).toBe("estimate");
		if (result.status !== "estimate") return;
		expect(result.perPoint.value).toBeCloseTo(perPoint, fx.money.digits);
	});

	it("keeps only the weeks the channel data covers from Monday to Sunday", () => {
		const rows = [0, 1, TWO].map((k) => ({ week: mondayAfter(fx.influence.firstMonday, k) }));
		const covered = fullWeeks(rows, { first: fx.influence.coverageFirst, last: fx.influence.coverageLast });
		expect(covered.map((row) => row.week)).toEqual([rows[1].week]);
		expect(fullWeeks(rows, { first: null, last: null })).toEqual([]);
	});

	it("says nothing when revenue only follows time", () => {
		const result = estimateInfluence(
			weeks(
				fx.influence.long,
				(k) => fx.influence.base + fx.influence.trend * k + fx.influence.noise[k % fx.influence.noise.length],
			),
			fx.influence.periodVisibility,
			1,
		);
		expect(result.status).toBe("insufficient");
	});
});

describe("GA4 revenue", () => {
	it("merges last click and first contact by transaction and splits rows without an id", () => {
		const sales = ga4Sales(fx.ga4.lastClick, fx.ga4.firstTouch);
		const byId = new Map(sales.map((sale) => [sale.id, sale]));
		expect(byId.get("T1")).toMatchObject({
			last: "chatgpt",
			first: "perplexity",
			landing: "/offre",
			day: "2026-12-01",
		});
		expect(byId.get("T2")).toMatchObject({ last: null, first: "gemini" });
		const pieces = sales.filter((sale) => sale.aggregate);
		expect(pieces).toHaveLength(TWO);
		expect(pieces[0].amount).toBe(fx.ga4.aggregateRevenue / TWO);
		const record = saleRecord(BRAND, pieces[0], "EUR");
		expect(record.orderKey.startsWith(UNMATCHABLE_PREFIX)).toBe(true);
		expect(saleRecord(BRAND, byId.get("T1") as never, "EUR").matchKeys).toEqual([orderHash(BRAND, "T1")]);
	});

	it("keeps rows without an id apart when their source or page only differs by case", () => {
		const sales = ga4Sales(fx.ga4.caseRows, { rows: [] });
		const keys = new Set(sales.map((sale) => saleRecord(BRAND, sale, "EUR").orderKey));
		expect(sales).toHaveLength(TWO);
		expect(keys.size).toBe(TWO);
	});

	it("adds up a transaction GA4 reports under ids that only differ by case, instead of losing one", () => {
		const sales = ga4Sales(fx.ga4.caseIds, { rows: [] });
		expect(sales).toHaveLength(1);
		expect(sales[0].amount).toBe(fx.ga4.caseIdsTotal);
	});
});

describe("periods", () => {
	const at = (iso: string) => new Date(iso);

	it("matches a store order with its GA4 copy across the comparison period's start, and counts it on the store's date", () => {
		const { edge } = fx;
		const result = dedupeOrders(
			[
				order({ orderKey: "early", matchKeys: ["early"], occurredAt: at(edge.storeBefore), lastAssistant: null }),
				order({
					source: "ga4",
					orderKey: "early",
					matchKeys: ["early"],
					occurredAt: at(edge.ga4Inside),
					lastAssistant: "chatgpt",
				}),
				order({ orderKey: "inside", matchKeys: ["inside"], occurredAt: at(edge.storeInside) }),
				order({ source: "ga4", orderKey: "inside", matchKeys: ["inside"], occurredAt: at(edge.storeInside) }),
				order({ orderKey: "before", matchKeys: ["before"], occurredAt: at(edge.previousInside) }),
				order({ source: "ga4", orderKey: "before", matchKeys: ["before"], occurredAt: at(edge.previousInside) }),
			],
			{ storeConnected: true },
		);
		const parts = split(result, { previousFrom: at(edge.previousFrom), from: at(edge.from), to: at(edge.to) });
		expect(parts.current.map((o) => o.orderKey)).toEqual(["inside"]);
		expect(parts.previous.map((o) => o.orderKey)).toEqual(["before"]);
		expect(parts.duplicates).toBe(1);
	});

	it("loads exchange rates early enough to convert the first month's costs", () => {
		expect(rateWindowStart(at(fx.edge.previousFrom))).toBe(fx.edge.rateFrom);
	});

	it("compares the monthly report with the calendar month before", () => {
		const march = previousMonth(at(fx.edge.reportNow));
		expect(march.month).toBe(fx.edge.reportMonth);
		expect(march.previousFrom.toISOString()).toBe(fx.edge.reportPreviousFrom);
	});
});
