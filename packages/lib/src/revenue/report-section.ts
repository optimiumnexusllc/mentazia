/**
 * "What AI brings in": the revenue block drawn in the client report and in the monthly one-page PDF, with the
 * report's fonts and layout. Every figure comes from `revenueView`; estimates are printed as such, with their
 * method.
 */

import type { Locale } from "@workspace/i18n";
import { ASSISTANT_LABELS } from "../ai-bots/classify";
import {
	advance,
	CONTENT,
	deltaColor,
	ensureSpace,
	heading,
	INK,
	LINE,
	label,
	MARGIN,
	MUTED,
	moveTo,
	type ReportCtx,
	SOFT,
	text,
} from "../client-report/render";
import { rateSourceLabel } from "./fx";
import { change, type Money } from "./model";
import layout from "./report-layout.json";
import { type RevenueView, revenueView } from "./view";

type T = (fr: string, en: string) => string;

const numberLocale = (locale: Locale) => (locale === "fr" ? "fr-FR" : "en-US");

export function formatMoney(locale: Locale, amount: number, currency: string): string {
	try {
		return new Intl.NumberFormat(numberLocale(locale), {
			style: "currency",
			currency,
			maximumFractionDigits: 0,
		}).format(amount);
	} catch {
		return `${Math.round(amount)} ${currency}`;
	}
}

/** "12 000 €", plus the amounts no rate could convert, each in its own currency. */
export function formatMoneyTotal(locale: Locale, money: Money, currency: string): string {
	const others = Object.entries(money.unconverted)
		.filter(([, amount]) => amount > 0)
		.map(([code, amount]) => formatMoney(locale, amount, code));
	return [formatMoney(locale, money.amount, currency), ...others].join(" + ");
}

export function formatChange(locale: Locale, value: number | null): string {
	if (value === null) return "—";
	const n = new Intl.NumberFormat(numberLocale(locale), { maximumFractionDigits: 0 }).format(value * layout.percent);
	const sign = value > 0 ? "+" : "";
	return locale === "fr" ? `${sign}${n} %` : `${sign}${n}%`;
}

const assistantName = (id: string) => ASSISTANT_LABELS[id] ?? id;

interface Tile {
	title: string;
	value: string;
	sub: string;
	delta: number | null;
}

function tiles(view: RevenueView, locale: Locale, t: T): Tile[] {
	const { current, previous, currency, roi } = view;
	const vs = t("vs période précédente", "vs previous period");
	const revenueChange = change(current.lastClick.revenue.amount, previous.lastClick.revenue.amount);
	const ordersChange = change(current.lastClick.orders, previous.lastClick.orders);
	const roiTile: Tile = roi.current
		? {
				title: roi.current.basis === "margin" ? t("ROI sur marge", "ROI on Margin") : t("ROI", "ROI"),
				value: formatChange(locale, roi.current.roi),
				sub: t(
					`coût ${formatMoney(locale, roi.current.cost, currency)}`,
					`cost ${formatMoney(locale, roi.current.cost, currency)}`,
				),
				delta: null,
			}
		: { title: t("ROI", "ROI"), value: "—", sub: t("coûts non saisis", "costs not entered"), delta: null };
	return [
		{
			title: t("CA venu des IA", "Revenue From AI"),
			value: formatMoney(locale, current.lastClick.revenue.amount, currency),
			sub: `${formatChange(locale, revenueChange)} ${vs}`,
			delta: revenueChange,
		},
		{
			title: t("Commandes", "Orders"),
			value: String(current.lastClick.orders),
			sub: `${formatChange(locale, ordersChange)} ${vs}`,
			delta: ordersChange,
		},
		{
			title: t("Panier moyen", "Average Order"),
			value: current.lastClick.aov === null ? "—" : formatMoney(locale, current.lastClick.aov, currency),
			sub: t("dernier clic IA", "last AI click"),
			delta: null,
		},
		roiTile,
	];
}

function drawTiles(ctx: ReportCtx, items: Tile[]): void {
	const { tiles: box } = layout;
	ensureSpace(ctx, layout.spaceForTiles);
	const width = (CONTENT - box.gap * (box.count - 1)) / box.count;
	const y = ctx.y - box.height;
	items.forEach((tile, i) => {
		const x = MARGIN + i * (width + box.gap);
		ctx.page.drawRectangle({
			x,
			y,
			width,
			height: box.height,
			color: SOFT,
			borderColor: LINE,
			borderWidth: layout.table.rule,
		});
		const inner = width - box.padding - box.padding;
		label(ctx, tile.title.toUpperCase(), x + box.padding, y + box.height - box.titleDrop, {
			size: box.titleSize,
			font: ctx.bold,
			color: MUTED,
			maxWidth: inner,
		});
		label(ctx, tile.value, x + box.padding, y + box.height - box.valueDrop, {
			size: box.valueSize,
			font: ctx.bold,
			maxWidth: inner,
		});
		label(ctx, tile.sub, x + box.padding, y + box.subRise, {
			size: box.subSize,
			color: deltaColor(tile.delta),
			maxWidth: inner,
		});
	});
	moveTo(ctx, y - layout.gap);
}

function drawRow(ctx: ReportCtx, cells: string[], columns: number[], header: boolean): void {
	const { table } = layout;
	ensureSpace(ctx, table.rowHeight);
	const y = ctx.y - table.rowHeight + table.baseline;
	cells.forEach((cell, i) => {
		const x = MARGIN + columns[i] * CONTENT;
		const next = i + 1 < columns.length ? columns[i + 1] * CONTENT : CONTENT;
		label(ctx, cell, x, y, {
			size: header ? table.headerSize : table.cellSize,
			font: header ? ctx.bold : ctx.regular,
			color: header ? MUTED : INK,
			maxWidth: next - columns[i] * CONTENT - table.baseline,
		});
	});
	ctx.page.drawLine({
		start: { x: MARGIN, y: y - table.baseline },
		end: { x: MARGIN + CONTENT, y: y - table.baseline },
		thickness: table.rule,
		color: LINE,
	});
	advance(ctx, table.rowHeight);
}

const pct = (locale: Locale, value: number | null) => formatChange(locale, value).replace("+", "");

function funnelTable(ctx: ReportCtx, view: RevenueView, locale: Locale, t: T): void {
	const rows = view.funnel.slice(0, layout.topAssistants);
	if (rows.length === 0) return;
	ensureSpace(ctx, layout.spaceForRows);
	const visits = view.sources.visits === "ga4" ? t("Sessions GA4", "GA4 Sessions") : t("Visites", "Visits");
	drawRow(
		ctx,
		[
			t("Assistant", "Assistant"),
			t("Visibilité", "Visibility"),
			visits,
			t("Commandes", "Orders"),
			t("CA", "Revenue"),
			t("Panier moyen", "Avg. Order"),
		],
		layout.funnelColumns,
		true,
	);
	rows.forEach((row) => {
		drawRow(
			ctx,
			[
				assistantName(row.assistant),
				pct(locale, row.visibility),
				String(row.visits),
				String(row.orders),
				formatMoneyTotal(locale, row.revenue, view.currency),
				row.aov === null ? "—" : formatMoney(locale, row.aov, view.currency),
			],
			layout.funnelColumns,
			false,
		);
	});
	advance(ctx, layout.gap);
}

function landingTable(ctx: ReportCtx, view: RevenueView, locale: Locale, t: T): void {
	const rows = view.landing.slice(0, layout.topPages);
	if (rows.length === 0) return;
	ensureSpace(ctx, layout.spaceForRows);
	drawRow(
		ctx,
		[
			t("Page d’arrivée", "Landing Page"),
			t("Commandes", "Orders"),
			t("CA", "Revenue"),
			t("Question suivie qui la cite", "Tracked Question Citing It"),
		],
		layout.landingColumns,
		true,
	);
	rows.forEach((row) => {
		drawRow(
			ctx,
			[
				row.path,
				String(row.orders),
				formatMoneyTotal(locale, row.revenue, view.currency),
				row.prompts[0]?.value ?? "—",
			],
			layout.landingColumns,
			false,
		);
	});
	advance(ctx, layout.gap);
}

function notes(view: RevenueView, locale: Locale, t: T): string[] {
	const lines: string[] = [];
	const { firstTouch, assisted, store } = view.current;
	if (firstTouch.orders > 0) {
		lines.push(
			t(
				`Premier contact IA : ${firstTouch.orders} commande(s), ${formatMoneyTotal(locale, firstTouch.revenue, view.currency)}, dont ${assisted.orders} conclue(s) par un autre canal.`,
				`First AI contact: ${firstTouch.orders} order(s), ${formatMoneyTotal(locale, firstTouch.revenue, view.currency)}, of which ${assisted.orders} closed through another channel.`,
			),
		);
	}
	if (store && store.revenue.amount > 0) {
		const share = view.current.lastClick.revenue.amount / store.revenue.amount;
		lines.push(
			t(
				`Part des ventes en ligne venue des IA : ${pct(locale, share)}.`,
				`Share of online sales from AI: ${pct(locale, share)}.`,
			),
		);
	}
	if (view.citationValue.value !== null) {
		lines.push(
			t(
				`Valeur estimée d’une citation : ${formatMoney(locale, view.citationValue.value, view.currency)} (CA IA ÷ ${view.citationValue.mentions} réponses suivies qui citent la marque ; estimation).`,
				`Estimated value of a citation: ${formatMoney(locale, view.citationValue.value, view.currency)} (AI revenue ÷ ${view.citationValue.mentions} tracked answers mentioning the brand; estimate).`,
			),
		);
	}
	if (view.influence.status === "estimate") {
		const range = view.influence.period;
		const money = (n: number) =>
			formatMoney(locale, n, view.influence.status === "estimate" ? view.influence.currency : view.currency);
		lines.push(
			t(
				`Influence IA (estimation) : ${money(range.value)} de CA direct et naturel associé à la visibilité (fourchette ${money(range.low)} à ${money(range.high)} ; régression sur ${view.influence.weeks} semaines, corrélation et non preuve).`,
				`AI influence (estimate): ${money(range.value)} of direct and organic revenue associated with visibility (range ${money(range.low)} to ${money(range.high)}; regression over ${view.influence.weeks} weeks, a correlation, not proof).`,
			),
		);
	}
	return lines;
}

function method(view: RevenueView, locale: Locale, t: T): string {
	const rates = [...new Set(view.rates.map((rate) => rateSourceLabel(rate.source, locale)))];
	const conversion = rates.length > 0 ? t(` Taux : ${rates.join(", ")}.`, ` Rates: ${rates.join(", ")}.`) : "";
	return t(
		`Méthode : une commande est attribuée à un assistant IA quand la visite qui l’a précédée venait de lui (référent ou utm_source ; Shopify, WooCommerce ou GA4). CA net des remboursements, compté le jour de la commande ; commandes en attente, annulées et de test exclues ; une commande vue par la boutique et par GA4 n’est comptée qu’une fois. C’est un minimum : beaucoup d’assistants n’envoient pas de référent.${conversion}`,
		`Method: an order is credited to an AI assistant when the visit before it came from that assistant (referrer or utm_source; Shopify, WooCommerce or GA4). Revenue net of refunds, counted on the order day; pending, cancelled and test orders left out; an order seen by both the store and GA4 counts once. It is a floor: many assistants send no referrer.${conversion}`,
	);
}

/** The revenue block: tiles, funnel by assistant, landing pages, notes and method. */
export function drawRevenueSection(ctx: ReportCtx, view: RevenueView, options: { title: boolean }): void {
	const locale = ctx.input.locale;
	const { t } = ctx;
	if (options.title) {
		heading(
			ctx,
			t("Ce que l’IA rapporte", "What AI Brings In"),
			t(
				"Ventes venues des assistants IA, comparées à la période précédente.",
				"Sales that came from AI assistants, against the previous period.",
			),
		);
	}
	drawTiles(ctx, tiles(view, locale, t));
	funnelTable(ctx, view, locale, t);
	landingTable(ctx, view, locale, t);
	notes(view, locale, t).forEach((line) => {
		text(ctx, `• ${line}`, { size: layout.textSize });
	});
	advance(ctx, layout.gap);
	text(ctx, method(view, locale, t), { size: layout.noteSize, color: MUTED });
}

/** Whether there is anything to show: a source has reported an order or a visit in the period. */
export function hasRevenueData(view: RevenueView): boolean {
	return (
		view.current.lastClick.orders + view.previous.lastClick.orders > 0 || view.funnel.some((row) => row.visits > 0)
	);
}

/** The client report's revenue section, or null when the brand has no revenue source. */
export async function revenueSectionFor(brandId: string, days: number, now: Date) {
	const view = await revenueView(brandId, { days, now, withInfluence: true });
	if (!hasRevenueData(view)) return null;
	return (ctx: ReportCtx) => {
		advance(ctx, layout.gap);
		drawRevenueSection(ctx, view, { title: true });
	};
}
