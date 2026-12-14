/**
 * Brings a Stripe account's products and prices in line with plans.ts and currency.ts, for the
 * `stripe-setup` command and the /admin/billing page alike. Prices are found by lookup key. Stripe prices are
 * immutable, so a changed amount, interval or default currency gets a new price that takes over the lookup
 * key (`transfer_lookup_key`): new checkouts use it, existing subscriptions stay on the old price. A currency
 * missing from a price is added to it, which changes nothing for current subscribers.
 */

import { createHash } from "node:crypto";
import {
	CURRENCIES,
	type Currency,
	planPrice,
	premiumAddonPrice,
	priceFor,
	stripeUnitAmount,
} from "@workspace/config/currency";
import {
	type BillingInterval,
	PLAN_KEYS,
	PLANS,
	PREMIUM_ADDON_LOOKUP_KEYS,
	stripePlanLookupKey,
} from "@workspace/config/plans";
import type Stripe from "stripe";
import { catalogLookupKeys } from "./catalog";

/** The product key recorded in each catalog product's metadata. */
export const CATALOG_METADATA_KEY = "elmo_catalog_key";
export const ADDON_PRODUCT_KEY = "premium-addon";

export type StripeInterval = "month" | "year";

export interface DesiredPrice {
	lookupKey: string;
	productKey: string;
	productName: string;
	interval: StripeInterval;
	/** In Stripe's minor units (cents, whole CFA francs), for every currency Mentazia sells in. */
	amounts: Record<Currency, number>;
}

const INTERVALS: ReadonlyArray<[BillingInterval, StripeInterval]> = [
	["monthly", "month"],
	["annual", "year"],
];

function minorAmounts(amountIn: (currency: Currency) => number): Record<Currency, number> {
	return Object.fromEntries(
		CURRENCIES.map((currency) => [currency, stripeUnitAmount(amountIn(currency), currency)]),
	) as Record<Currency, number>;
}

export function desiredCatalog(): DesiredPrice[] {
	const plans = PLAN_KEYS.flatMap((key) =>
		INTERVALS.map(([interval, stripeInterval]) => ({
			lookupKey: stripePlanLookupKey(key, interval),
			productKey: key,
			productName: `Mentazia ${PLANS[key].name}`,
			interval: stripeInterval,
			amounts: minorAmounts((currency) => priceFor(planPrice(key, currency), interval)),
		})),
	);
	const addon = INTERVALS.map(([interval, stripeInterval]) => ({
		lookupKey: PREMIUM_ADDON_LOOKUP_KEYS[interval],
		productKey: ADDON_PRODUCT_KEY,
		productName: "Mentazia · Prompts premium supplémentaires",
		interval: stripeInterval,
		amounts: minorAmounts((currency) => priceFor(premiumAddonPrice(currency), interval)),
	}));
	return [...plans, ...addon];
}

export interface ExistingPrice {
	id: string;
	lookupKey: string;
	active: boolean;
	currency: string;
	interval: string | null;
	amounts: Record<string, number | null>;
	productId: string;
	productActive: boolean | null;
}

function productOf(price: Stripe.Price): { id: string; active: boolean | null } {
	const product = price.product;
	if (typeof product === "string") return { id: product, active: null };
	return {
		id: product.id,
		active: "deleted" in product && product.deleted ? false : (product as Stripe.Product).active,
	};
}

export function summarizePrice(price: Stripe.Price): ExistingPrice {
	const amounts: Record<string, number | null> = {
		...Object.fromEntries(
			Object.entries(price.currency_options ?? {}).map(([currency, option]) => [currency, option.unit_amount]),
		),
		[price.currency]: price.unit_amount,
	};
	const product = productOf(price);
	return {
		id: price.id,
		lookupKey: price.lookup_key ?? "",
		active: price.active,
		currency: price.currency,
		interval: price.recurring?.interval ?? null,
		amounts,
		productId: product.id,
		productActive: product.active,
	};
}

export type CellStatus = "ok" | "absent" | "amount" | "missing-currency";

export interface DiffCell {
	currency: Currency;
	expected: number;
	actual: number | null;
	status: CellStatus;
}

export type RowProblem = "absent" | "archived" | "interval" | "default-currency" | "product-archived";

export type RowStatus = "ok" | "absent" | "changed" | "archived" | "currencies";

export interface DiffRow {
	desired: DesiredPrice;
	existing: ExistingPrice | null;
	cells: DiffCell[];
	problems: RowProblem[];
	status: RowStatus;
}

function cellFor(desired: DesiredPrice, existing: ExistingPrice | null, currency: Currency): DiffCell {
	const expected = desired.amounts[currency];
	if (!existing) return { currency, expected, actual: null, status: "absent" };
	const actual = existing.amounts[currency] ?? null;
	if (actual === null) return { currency, expected, actual, status: "missing-currency" };
	return { currency, expected, actual, status: actual === expected ? "ok" : "amount" };
}

function rowProblems(desired: DesiredPrice, existing: ExistingPrice | null): RowProblem[] {
	if (!existing) return ["absent"];
	const problems: RowProblem[] = [];
	if (!existing.active) problems.push("archived");
	if (existing.interval !== desired.interval) problems.push("interval");
	if (existing.currency !== "usd") problems.push("default-currency");
	if (existing.productActive === false) problems.push("product-archived");
	return problems;
}

function rowStatus(cells: readonly DiffCell[], problems: readonly RowProblem[]): RowStatus {
	if (problems.includes("absent")) return "absent";
	if (problems.includes("interval") || problems.includes("default-currency")) return "changed";
	if (cells.some((cell) => cell.status === "amount")) return "changed";
	if (problems.includes("archived")) return "archived";
	if (cells.some((cell) => cell.status === "missing-currency")) return "currencies";
	return problems.length > 0 ? "archived" : "ok";
}

/** Several prices can carry a lookup key only transiently; the active one, then the newest, is the one checkout gets. */
function pickExisting(prices: readonly ExistingPrice[], lookupKey: string): ExistingPrice | null {
	const candidates = prices.filter((price) => price.lookupKey === lookupKey);
	return candidates.find((price) => price.active) ?? candidates[0] ?? null;
}

export function diffCatalog(desired: readonly DesiredPrice[], existing: readonly ExistingPrice[]): DiffRow[] {
	return desired.map((wanted) => {
		const found = pickExisting(existing, wanted.lookupKey);
		const cells = CURRENCIES.map((currency) => cellFor(wanted, found, currency));
		const problems = rowProblems(wanted, found);
		return { desired: wanted, existing: found, cells, problems, status: rowStatus(cells, problems) };
	});
}

export interface CatalogProduct {
	id: string;
	key: string;
	active: boolean;
}

export type SyncAction =
	| { kind: "create-product"; productKey: string; name: string }
	| { kind: "reactivate-product"; productId: string; productKey: string }
	| {
			kind: "create-price";
			lookupKey: string;
			productKey: string;
			interval: StripeInterval;
			amounts: Record<Currency, number>;
			/** The price that held the lookup key, whose subscribers stay on it. */
			replaces: string | null;
	  }
	| { kind: "add-currencies"; priceId: string; lookupKey: string; amounts: Partial<Record<Currency, number>> }
	| { kind: "reactivate-price"; priceId: string; lookupKey: string };

function priceActions(row: DiffRow): SyncAction[] {
	const { desired, existing } = row;
	if (!existing || row.status === "changed") {
		return [
			{
				kind: "create-price",
				lookupKey: desired.lookupKey,
				productKey: desired.productKey,
				interval: desired.interval,
				amounts: desired.amounts,
				replaces: existing?.id ?? null,
			},
		];
	}
	const actions: SyncAction[] = [];
	if (!existing.active) actions.push({ kind: "reactivate-price", priceId: existing.id, lookupKey: desired.lookupKey });
	const missing = row.cells.filter((cell) => cell.status === "missing-currency");
	if (missing.length > 0) {
		actions.push({
			kind: "add-currencies",
			priceId: existing.id,
			lookupKey: desired.lookupKey,
			// Every currency is sent, so the result is the same whether Stripe merges or replaces the options.
			amounts: Object.fromEntries(
				row.cells.filter((cell) => cell.currency !== existing.currency).map((cell) => [cell.currency, cell.expected]),
			),
		});
	}
	return actions;
}

function productActions(
	rows: readonly DiffRow[],
	products: readonly CatalogProduct[],
	priceSteps: readonly SyncAction[],
): SyncAction[] {
	const needed = new Set(priceSteps.flatMap((step) => (step.kind === "create-price" ? [step.productKey] : [])));
	const byKey = new Map(products.map((product) => [product.key, product]));
	const names = new Map(rows.map((row) => [row.desired.productKey, row.desired.productName]));
	const fromCatalog = [...needed].flatMap((key): SyncAction[] => {
		const product = byKey.get(key);
		if (!product) return [{ kind: "create-product", productKey: key, name: names.get(key) ?? key }];
		return product.active ? [] : [{ kind: "reactivate-product", productId: product.id, productKey: key }];
	});
	const reactivated = new Set(
		fromCatalog.flatMap((step) => (step.kind === "reactivate-product" ? [step.productId] : [])),
	);
	const fromPrices = rows.flatMap((row): SyncAction[] => {
		const existing = row.existing;
		if (existing?.productActive !== false || row.status === "changed" || reactivated.has(existing.productId)) {
			return [];
		}
		reactivated.add(existing.productId);
		return [{ kind: "reactivate-product", productId: existing.productId, productKey: row.desired.productKey }];
	});
	return [...fromCatalog, ...fromPrices];
}

/** Products first, so every new price has one to hang on. */
export function planCatalogSync(rows: readonly DiffRow[], products: readonly CatalogProduct[]): SyncAction[] {
	const prices = rows.flatMap(priceActions);
	return [...productActions(rows, products, prices), ...prices];
}

const HASH_LENGTH = 24;

function digest(value: unknown): string {
	return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, HASH_LENGTH);
}

/** Identifies a plan, so the page runs exactly what the administrator previewed. */
export function planFingerprint(mode: string, actions: readonly SyncAction[]): string {
	return digest({ mode, actions });
}

/** Same action on the same account state, same key: a repeated click or network retry creates nothing twice. */
export function syncIdempotencyKey(mode: string, action: SyncAction): string {
	return `mentazia-sync-${digest({ mode, action })}`;
}

export type CatalogClient = {
	prices: Pick<Stripe["prices"], "list" | "create" | "update">;
	products: Pick<Stripe["products"], "list" | "create" | "update">;
	subscriptions: Pick<Stripe["subscriptions"], "list">;
};

// https://docs.stripe.com/api/prices/list: "You can specify up to 10 lookup_keys."
const LOOKUP_KEYS_PER_LIST = 10;
const LIST_PAGE = 100;
const MAX_PRODUCTS = 1000;

function chunk<T>(items: readonly T[], size: number): T[][] {
	return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
		items.slice(index * size, index * size + size),
	);
}

/** Active and archived prices alike, so an archived catalog price shows as such rather than as absent. */
export async function fetchCatalogPrices(
	client: CatalogClient,
	lookupKeys = catalogLookupKeys(),
): Promise<ExistingPrice[]> {
	const pages = await Promise.all(
		chunk(lookupKeys, LOOKUP_KEYS_PER_LIST).map((keys) =>
			client.prices.list({
				lookup_keys: keys,
				limit: LIST_PAGE,
				expand: ["data.currency_options", "data.product"],
			}),
		),
	);
	return pages.flatMap((page) => page.data.map(summarizePrice));
}

export async function fetchCatalogProducts(client: CatalogClient): Promise<CatalogProduct[]> {
	const products = await client.products.list({ limit: LIST_PAGE }).autoPagingToArray({ limit: MAX_PRODUCTS });
	return products.flatMap((product) => {
		const key = product.metadata?.[CATALOG_METADATA_KEY];
		return key ? [{ id: product.id, key, active: product.active }] : [];
	});
}

const SUBSCRIBER_COUNT_CAP = 1000;
const ENDED_STATUSES: ReadonlySet<string> = new Set(["canceled", "incomplete_expired"]);

/** Subscriptions still billed on a price, counted up to SUBSCRIBER_COUNT_CAP (`capped` past it). */
export async function countSubscribers(
	client: CatalogClient,
	priceId: string,
): Promise<{ count: number; capped: boolean }> {
	const subscriptions = await client.subscriptions
		.list({ price: priceId, status: "all", limit: LIST_PAGE })
		.autoPagingToArray({ limit: SUBSCRIBER_COUNT_CAP });
	const live = subscriptions.filter((subscription) => !ENDED_STATUSES.has(subscription.status));
	return { count: live.length, capped: subscriptions.length >= SUBSCRIBER_COUNT_CAP };
}

export interface CatalogState {
	rows: DiffRow[];
	products: CatalogProduct[];
	actions: SyncAction[];
}

export async function readCatalogState(client: CatalogClient): Promise<CatalogState> {
	const [prices, products] = await Promise.all([fetchCatalogPrices(client), fetchCatalogProducts(client)]);
	const rows = diffCatalog(desiredCatalog(), prices);
	return { rows, products, actions: planCatalogSync(rows, products) };
}

function currencyOptions(amounts: Partial<Record<Currency, number>>, except: string) {
	return Object.fromEntries(
		Object.entries(amounts)
			.filter(([currency]) => currency !== except)
			.map(([currency, amount]) => [currency, { unit_amount: amount as number }]),
	);
}

export interface SyncStepResult {
	action: SyncAction;
	/** The id of the product or price created or changed. */
	id: string;
}

interface RunContext {
	client: CatalogClient;
	mode: string;
	productIds: Map<string, string>;
}

type StepRunner<K extends SyncAction["kind"]> = (
	context: RunContext,
	action: Extract<SyncAction, { kind: K }>,
	options: { idempotencyKey: string },
) => Promise<string>;

const STEP_RUNNERS: { [K in SyncAction["kind"]]: StepRunner<K> } = {
	"create-product": async ({ client, productIds }, action, options) => {
		const product = await client.products.create(
			{ name: action.name, metadata: { [CATALOG_METADATA_KEY]: action.productKey } },
			options,
		);
		productIds.set(action.productKey, product.id);
		return product.id;
	},
	"reactivate-product": async ({ client }, action, options) => {
		await client.products.update(action.productId, { active: true }, options);
		return action.productId;
	},
	"create-price": async ({ client, productIds }, action, options) => {
		const product = productIds.get(action.productKey);
		if (!product) throw new Error(`No Stripe product for "${action.productKey}"`);
		const price = await client.prices.create(
			{
				product,
				currency: "usd",
				unit_amount: action.amounts.usd,
				recurring: { interval: action.interval },
				currency_options: currencyOptions(action.amounts, "usd"),
				lookup_key: action.lookupKey,
				transfer_lookup_key: true,
			},
			options,
		);
		return price.id;
	},
	"add-currencies": async ({ client }, action, options) => {
		await client.prices.update(action.priceId, { currency_options: currencyOptions(action.amounts, "usd") }, options);
		return action.priceId;
	},
	"reactivate-price": async ({ client }, action, options) => {
		await client.prices.update(action.priceId, { active: true }, options);
		return action.priceId;
	},
};

function runStep(context: RunContext, action: SyncAction): Promise<string> {
	const runner = STEP_RUNNERS[action.kind] as StepRunner<SyncAction["kind"]>;
	return runner(context, action as never, { idempotencyKey: syncIdempotencyKey(context.mode, action) });
}

/**
 * Runs the steps in order and stops at the first failure, returning what was done. Re-running is safe:
 * finished steps no longer appear in a fresh plan, and identical steps reuse their idempotency key.
 */
export async function executeCatalogSync(
	client: CatalogClient,
	mode: string,
	actions: readonly SyncAction[],
	products: readonly CatalogProduct[],
): Promise<{ done: SyncStepResult[]; failed: { action: SyncAction; message: string } | null }> {
	// An active product wins over an archived one with the same catalog key.
	const ordered = [...products].sort((a, b) => Number(a.active) - Number(b.active));
	const context: RunContext = {
		client,
		mode,
		productIds: new Map(ordered.map((product) => [product.key, product.id])),
	};
	type Outcome = { done: SyncStepResult[]; failed: { action: SyncAction; message: string } | null };
	return actions.reduce<Promise<Outcome>>(
		async (previous, action) => {
			const outcome = await previous;
			if (outcome.failed) return outcome;
			try {
				return { done: [...outcome.done, { action, id: await runStep(context, action) }], failed: null };
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return { done: outcome.done, failed: { action, message } };
			}
		},
		Promise.resolve({ done: [], failed: null }),
	);
}
