/**
 * The OpenAI product feed schema (developers.openai.com/commerce/specs/file-upload/products),
 * read December 2026: the fields Mentazia fills and the checks a row must pass before ChatGPT
 * accepts it. Errors reject the row; warnings keep it but cost visibility or a dropped field.
 */

export const AVAILABILITIES = ["in_stock", "out_of_stock", "pre_order", "backorder", "unknown"] as const;
export type Availability = (typeof AVAILABILITIES)[number];

export const CONDITIONS = ["new", "refurbished", "used"] as const;

export interface FeedItem {
	item_id: string;
	title: string;
	description: string;
	url: string;
	brand: string;
	seller_name: string;
	image_url: string;
	availability: string;
	price: string;
	target_countries: string[];
	store_country: string;
	additional_image_urls?: string[];
	gtin?: string;
	mpn?: string;
	group_id?: string;
	sale_price?: string;
	shipping_price?: string;
	accepts_returns?: boolean;
	return_deadline_in_days?: number;
	return_policy?: string;
	condition?: string;
	product_category?: string;
	color?: string;
	size?: string;
	seller_url?: string;
	seller_privacy_policy?: string;
	seller_tos?: string;
	is_eligible_search: boolean;
	is_eligible_checkout: boolean;
}

export const REQUIRED_FIELDS = [
	"item_id",
	"title",
	"description",
	"url",
	"brand",
	"seller_name",
	"image_url",
	"availability",
	"price",
	"target_countries",
	"store_country",
] as const satisfies readonly (keyof FeedItem)[];

/** Column order of the tabular exports: required fields first, as the spec lists them. */
export const FEED_COLUMNS: readonly (keyof FeedItem)[] = [
	...REQUIRED_FIELDS,
	"additional_image_urls",
	"gtin",
	"mpn",
	"group_id",
	"sale_price",
	"shipping_price",
	"accepts_returns",
	"return_deadline_in_days",
	"return_policy",
	"condition",
	"product_category",
	"color",
	"size",
	"seller_url",
	"seller_privacy_policy",
	"seller_tos",
	"is_eligible_search",
	"is_eligible_checkout",
];

export type IssueLevel = "error" | "warning";

export type IssueCode =
	| "missing"
	| "invalid-url"
	| "invalid-availability"
	| "invalid-price"
	| "invalid-country"
	| "invalid-gtin"
	| "invalid-sale-price"
	| "invalid-shipping-price"
	| "invalid-condition"
	| "invalid-return-days"
	| "title-too-long"
	| "description-too-long"
	| "no-identifier"
	| "no-returns"
	| "no-shipping"
	| "duplicate-id";

export interface FeedIssue {
	field: string;
	level: IssueLevel;
	code: IssueCode;
}

export const TITLE_MAX = 150;
export const DESCRIPTION_MAX = 5000;

export function isHttpUrl(value: unknown): value is string {
	if (typeof value !== "string" || !value) return false;
	try {
		const url = new URL(value);
		return (url.protocol === "https:" || url.protocol === "http:") && Boolean(url.hostname.includes("."));
	} catch {
		return false;
	}
}

// 8, 12, 13 or 14 digits: matches "4006381333931", rejects "400-638-133".
const GTIN_SHAPE = /^(\d{8}|\d{12}|\d{13}|\d{14})$/;
// Three capitals: matches "EUR", rejects "eur" or "EURO".
const CURRENCY_SHAPE = /^[A-Z]{3}$/;
// Amount, one space, currency: matches "79.99 USD", rejects "79,99 €" or "1,299.00 USD".
const MONEY_SHAPE = /^(\d+(?:\.\d+)?) ([A-Z]{3})$/;
// Two capitals: matches "FR", rejects "fr" or "FRA".
const COUNTRY = /^[A-Z]{2}$/;

const GS1_ODD_WEIGHT = 3;
const GS1_EVEN_WEIGHT = 1;
const DECIMAL_BASE = 10;
const DEFAULT_MINOR_UNITS = 2;

/** GS1 mod-10 check digit over GTIN-8, -12, -13 and -14. */
export function isValidGtin(value: string): boolean {
	if (!GTIN_SHAPE.test(value)) return false;
	const digits = value.split("").map(Number);
	const check = digits.pop() ?? 0;
	const sum = digits
		.reverse()
		.reduce((total, digit, index) => total + digit * (index % 2 === 0 ? GS1_ODD_WEIGHT : GS1_EVEN_WEIGHT), 0);
	return (DECIMAL_BASE - (sum % DECIMAL_BASE)) % DECIMAL_BASE === check;
}

function minorUnits(currency: string): number {
	try {
		return (
			new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ??
			DEFAULT_MINOR_UNITS
		);
	} catch {
		return DEFAULT_MINOR_UNITS;
	}
}

export function isCurrencyCode(value: string): boolean {
	if (!CURRENCY_SHAPE.test(value)) return false;
	try {
		new Intl.NumberFormat("en", { style: "currency", currency: value });
		return true;
	} catch {
		return false;
	}
}

/** `79.99 USD`: a decimal point, no grouping, the currency's own number of decimals. */
export function formatMoney(amount: number, currency: string): string | null {
	const code = currency.trim().toUpperCase();
	if (!Number.isFinite(amount) || amount < 0 || !isCurrencyCode(code)) return null;
	return `${amount.toFixed(minorUnits(code))} ${code}`;
}

export interface Money {
	amount: number;
	currency: string;
}

export function parseMoney(value: unknown): Money | null {
	if (typeof value !== "string") return null;
	const match = value.trim().match(MONEY_SHAPE);
	if (!match?.[1] || !match[2] || !isCurrencyCode(match[2])) return null;
	return { amount: Number(match[1]), currency: match[2] };
}

function present(value: unknown): boolean {
	if (Array.isArray(value)) return value.length > 0;
	return value !== undefined && value !== null && String(value).trim() !== "";
}

type Push = (field: string, level: IssueLevel, code: IssueCode) => void;

function checkRequired(item: Partial<FeedItem>, push: Push): void {
	REQUIRED_FIELDS.filter((field) => !present(item[field])).forEach((field) => {
		push(field, "error", "missing");
	});
}

function checkUrls(item: Partial<FeedItem>, push: Push): void {
	const invalid = (field: keyof FeedItem) => present(item[field]) && !isHttpUrl(item[field]);
	(["url", "image_url"] as const).filter(invalid).forEach((field) => {
		push(field, "error", "invalid-url");
	});
	(["return_policy", "seller_url", "seller_privacy_policy", "seller_tos"] as const).filter(invalid).forEach((field) => {
		push(field, "warning", "invalid-url");
	});
	if (item.additional_image_urls?.some((url) => !isHttpUrl(url))) {
		push("additional_image_urls", "warning", "invalid-url");
	}
}

function checkPrices(item: Partial<FeedItem>, push: Push): void {
	const price = parseMoney(item.price);
	if (present(item.price) && (!price || price.amount <= 0)) push("price", "error", "invalid-price");
	if (present(item.sale_price)) {
		const sale = parseMoney(item.sale_price);
		const valid = price && sale && sale.amount > 0 && sale.amount < price.amount && sale.currency === price.currency;
		if (!valid) push("sale_price", "warning", "invalid-sale-price");
	}
	if (present(item.shipping_price)) {
		const shipping = parseMoney(item.shipping_price);
		if (!shipping || (price && shipping.currency !== price.currency)) {
			push("shipping_price", "warning", "invalid-shipping-price");
		}
	} else {
		push("shipping_price", "warning", "no-shipping");
	}
}

function checkCodes(item: Partial<FeedItem>, push: Push): void {
	if (present(item.availability) && !(AVAILABILITIES as readonly string[]).includes(String(item.availability))) {
		push("availability", "error", "invalid-availability");
	}
	if (present(item.target_countries) && !item.target_countries?.every((code) => COUNTRY.test(code))) {
		push("target_countries", "error", "invalid-country");
	}
	if (present(item.store_country) && !COUNTRY.test(String(item.store_country))) {
		push("store_country", "error", "invalid-country");
	}
	if (present(item.condition) && !(CONDITIONS as readonly string[]).includes(String(item.condition))) {
		push("condition", "warning", "invalid-condition");
	}
	if (present(item.gtin) && !isValidGtin(String(item.gtin))) push("gtin", "warning", "invalid-gtin");
	if (!present(item.gtin) && !present(item.mpn)) push("gtin", "warning", "no-identifier");
}

function checkTextAndReturns(item: Partial<FeedItem>, push: Push): void {
	if ((item.title?.length ?? 0) > TITLE_MAX) push("title", "warning", "title-too-long");
	if ((item.description?.length ?? 0) > DESCRIPTION_MAX) push("description", "warning", "description-too-long");
	if (item.accepts_returns === undefined && !present(item.return_policy)) {
		push("accepts_returns", "warning", "no-returns");
	}
	const days = item.return_deadline_in_days;
	if (days !== undefined && (!Number.isInteger(days) || days <= 0 || item.accepts_returns !== true)) {
		push("return_deadline_in_days", "warning", "invalid-return-days");
	}
}

/** Every issue of one row, in field order. */
export function validateFeedItem(item: Partial<FeedItem>): FeedIssue[] {
	const issues: FeedIssue[] = [];
	const push: Push = (field, level, code) => {
		issues.push({ field, level, code });
	};
	checkRequired(item, push);
	checkUrls(item, push);
	checkPrices(item, push);
	checkCodes(item, push);
	checkTextAndReturns(item, push);
	return issues;
}

const DROPPED_WHEN_INVALID = new Set<IssueCode>([
	"invalid-gtin",
	"invalid-sale-price",
	"invalid-shipping-price",
	"invalid-condition",
	"invalid-return-days",
	"invalid-url",
]);

/**
 * What is published: fields the spec says are dropped or ignored when invalid are removed
 * rather than sent, so one bad optional value never costs the row.
 */
export function publishableItem(item: FeedItem, issues: readonly FeedIssue[]): FeedItem {
	const dropped = new Set(
		issues
			.filter((issue) => issue.level === "warning" && DROPPED_WHEN_INVALID.has(issue.code))
			.map((issue) => issue.field),
	);
	const out = Object.fromEntries(
		Object.entries(item).filter(([field]) => !dropped.has(field) || field === "url" || field === "image_url"),
	) as unknown as FeedItem;
	if (out.title.length > TITLE_MAX) out.title = `${out.title.slice(0, TITLE_MAX - 1)}…`;
	if (out.description.length > DESCRIPTION_MAX) out.description = `${out.description.slice(0, DESCRIPTION_MAX - 1)}…`;
	return out;
}

export function hasErrors(issues: readonly FeedIssue[]): boolean {
	return issues.some((issue) => issue.level === "error");
}

/** Flags duplicate ids: the spec wants one stable id per item, never reused. */
export function markDuplicates(rows: Array<{ item: Partial<FeedItem>; issues: FeedIssue[] }>): void {
	const seen = new Set<string>();
	rows.forEach((row) => {
		const id = row.item.item_id;
		if (!id) return;
		if (seen.has(id)) row.issues.push({ field: "item_id", level: "error", code: "duplicate-id" });
		seen.add(id);
	});
}
