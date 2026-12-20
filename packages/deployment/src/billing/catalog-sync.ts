/**
 * Brings a Stripe account's products and prices in line with plans.ts and currency.ts, for the
 * `stripe-setup` command and the /admin/billing page alike. Prices are found by lookup key. Stripe prices are
 * immutable, so a changed amount, interval or default currency gets a new price that takes over the lookup
 * key (`transfer_lookup_key`): new checkouts use it, existing subscriptions stay on the old price, which then
 * has no lookup key. So every catalog price carries its key in metadata (`elmo_price_key`), and every price
 * of a catalog product is recorded by id (billing_catalog_prices) before any key moves: the old price's
 * subscribers stay recognized as on their plan or add-on. A currency missing from a price is added to it,
 * which changes nothing for current subscribers.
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
import { type CatalogPriceRecord, PRICE_KEY_METADATA } from "@workspace/lib/billing/catalog-prices";
import type Stripe from "stripe";
import { catalogLookupKeys } from "./catalog";
import { type PortalClient, type PortalState, readPortalState, requireImmediatePortalProration } from "./portal-config";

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
	/** The catalog key in the price's metadata, if any. */
	priceKey: string | null;
	livemode: boolean;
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
		priceKey: price.metadata?.[PRICE_KEY_METADATA] ?? null,
		livemode: price.livemode,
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
	| { kind: "reactivate-price"; priceId: string; lookupKey: string }
	/** Writes the catalog key into the price's metadata, so it is recognized after its lookup key moves. */
	| { kind: "tag-price"; priceId: string; lookupKey: string }
	/** Makes the default customer portal configuration invoice a plan change's difference at once. */
	| { kind: "portal-proration"; configurationId: string };

function tagAction(row: DiffRow): SyncAction[] {
	const { desired, existing } = row;
	if (!existing || existing.priceKey === desired.lookupKey) return [];
	return [{ kind: "tag-price", priceId: existing.id, lookupKey: desired.lookupKey }];
}

function priceActions(row: DiffRow): SyncAction[] {
	const { desired, existing } = row;
	if (!existing || row.status === "changed") {
		return [
			...tagAction(row),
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
	const actions: SyncAction[] = [...tagAction(row)];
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

/**
 * `attempt` is random per click (or CLI run): a network retry of that click reuses its keys and creates nothing
 * twice, while a later click is a new request Stripe does not answer from its 24-hour idempotency cache.
 */
export function syncIdempotencyKey(mode: string, action: SyncAction, attempt: string): string {
	return `mentazia-sync-${digest({ mode, action, attempt })}`;
}

export type CatalogClient = PortalClient & {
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

const MAX_PRICES_PER_PRODUCT = 1000;

/**
 * Every price of every catalog product, archived or keyless included, with the catalog key its product and
 * interval stand for: it finds the old prices whose lookup key already moved.
 */
export async function fetchProductPrices(
	client: CatalogClient,
	products: readonly CatalogProduct[],
): Promise<CatalogPriceRecord[]> {
	const desired = desiredCatalog();
	const lists = await Promise.all(
		products.map(async (product) => {
			const prices = await client.prices
				.list({ product: product.id, limit: LIST_PAGE })
				.autoPagingToArray({ limit: MAX_PRICES_PER_PRODUCT });
			return prices.flatMap((price): CatalogPriceRecord[] => {
				const key = desired.find(
					(wanted) => wanted.productKey === product.key && wanted.interval === price.recurring?.interval,
				)?.lookupKey;
				return key ? [{ stripePriceId: price.id, priceKey: key, livemode: price.livemode }] : [];
			});
		}),
	);
	return lists.flat();
}

export interface CatalogState {
	rows: DiffRow[];
	products: CatalogProduct[];
	/** A missing or unreadable configuration has no action: the console shows it as blocking. */
	portal: PortalState;
	actions: SyncAction[];
	/** Every catalog price found, to be recorded before any step runs. */
	known: CatalogPriceRecord[];
}

export async function readCatalogState(client: CatalogClient): Promise<CatalogState> {
	const [prices, products, portal] = await Promise.all([
		fetchCatalogPrices(client),
		fetchCatalogProducts(client),
		readPortalState(client),
	]);
	const rows = diffCatalog(desiredCatalog(), prices);
	const byLookupKey = prices.flatMap((price): CatalogPriceRecord[] =>
		price.lookupKey ? [{ stripePriceId: price.id, priceKey: price.lookupKey, livemode: price.livemode }] : [],
	);
	const known = [...byLookupKey, ...(await fetchProductPrices(client, products))];
	const portalSteps: SyncAction[] =
		portal.status === "proration" ? [{ kind: "portal-proration", configurationId: portal.configurationId }] : [];
	return { rows, products, portal, actions: [...planCatalogSync(rows, products), ...portalSteps], known };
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
	record: (records: CatalogPriceRecord[]) => Promise<void>;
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
	"create-price": async ({ client, productIds, record }, action, options) => {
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
				metadata: { [PRICE_KEY_METADATA]: action.lookupKey },
			},
			options,
		);
		await record([{ stripePriceId: price.id, priceKey: action.lookupKey, livemode: price.livemode }]);
		return price.id;
	},
	"tag-price": async ({ client }, action, options) => {
		await client.prices.update(action.priceId, { metadata: { [PRICE_KEY_METADATA]: action.lookupKey } }, options);
		return action.priceId;
	},
	"add-currencies": async ({ client }, action, options) => {
		await client.prices.update(action.priceId, { currency_options: currencyOptions(action.amounts, "usd") }, options);
		return action.priceId;
	},
	"reactivate-price": async ({ client }, action, options) => {
		await client.prices.update(action.priceId, { active: true }, options);
		return action.priceId;
	},
	"portal-proration": ({ client }, action, options) =>
		requireImmediatePortalProration(client, action.configurationId, options),
};

function runStep(context: RunContext, action: SyncAction, attempt: string): Promise<string> {
	const runner = STEP_RUNNERS[action.kind] as StepRunner<SyncAction["kind"]>;
	return runner(context, action as never, { idempotencyKey: syncIdempotencyKey(context.mode, action, attempt) });
}

export interface SyncRun {
	mode: string;
	state: Pick<CatalogState, "actions" | "products" | "known">;
	/** Random per click or CLI run, reused only by a retry of that same run. */
	attempt: string;
	/** Stores catalog prices by id (billing_catalog_prices); a failure stops the run before any key moves. */
	record: (records: CatalogPriceRecord[]) => Promise<void>;
}

export type SyncOutcome = { done: SyncStepResult[]; failed: { action: SyncAction | null; message: string } | null };

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Records every catalog price found, then runs the steps in order and stops at the first failure, returning
 * what was done. Re-running is safe: finished steps no longer appear in a fresh plan.
 */
export async function executeCatalogSync(client: CatalogClient, run: SyncRun): Promise<SyncOutcome> {
	const { actions, products, known } = run.state;
	try {
		await run.record(known);
	} catch (error) {
		return { done: [], failed: { action: null, message: `catalog prices not recorded: ${errorMessage(error)}` } };
	}
	// An active product wins over an archived one with the same catalog key.
	const ordered = [...products].sort((a, b) => Number(a.active) - Number(b.active));
	const context: RunContext = {
		client,
		mode: run.mode,
		productIds: new Map(ordered.map((product) => [product.key, product.id])),
		record: run.record,
	};
	type Outcome = SyncOutcome;
	return actions.reduce<Promise<Outcome>>(
		async (previous, action) => {
			const outcome = await previous;
			if (outcome.failed) return outcome;
			try {
				return { done: [...outcome.done, { action, id: await runStep(context, action, run.attempt) }], failed: null };
			} catch (error) {
				return { done: outcome.done, failed: { action, message: errorMessage(error) } };
			}
		},
		Promise.resolve({ done: [], failed: null }),
	);
}
