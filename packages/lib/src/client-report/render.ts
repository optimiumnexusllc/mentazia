/**
 * The client report: a branded PDF an agency hands its customer. Everything it
 * prints arrives already computed and, for audit text, already localized, so
 * this file only lays out pages. Fonts are embedded and subset, so accented and
 * extended-Latin names print as typed.
 */

import fontkit from "@pdf-lib/fontkit";
import { getModelMeta } from "@workspace/config/models";
import { type Color, PDFDocument, type PDFFont, type PDFImage, type PDFPage, rgb } from "pdf-lib";
import type { DigestAlert, PeriodComparison } from "../brand-summary/summary";
import { POPPINS_BOLD, POPPINS_REGULAR } from "./fonts/index.generated";

export type ReportLocale = "fr" | "en";

export interface ClientReportBranding {
	/** Shown on the cover and in every footer; empty means the report is Mentazia's own. */
	agencyName: string;
	logo?: { bytes: Uint8Array; type: "png" | "jpg" } | null;
	/** #rrggbb */
	color: string;
	website?: string;
	contactEmail?: string;
	footerNote?: string;
	poweredBy: boolean;
}

export interface ClientReportAuditRow {
	title: string;
	status: "pass" | "warn" | "fail";
	finding: string;
	fix: string;
	weight: number;
}

export interface ClientReportInput {
	locale: ReportLocale;
	brand: { name: string; website: string };
	period: { from: Date; to: Date; days: number };
	comparison: PeriodComparison;
	audit: { score: number; grade: string; url: string; rows: ClientReportAuditRow[] } | null;
	geo: { score: number; grade: string } | null;
	branding: ClientReportBranding;
	generatedAt: Date;
	/** Pages header and PDF title; the AI visibility report's own by default. */
	title?: string;
	/** Extra sections drawn after the prompts, such as AI revenue. */
	extraSections?: Array<(ctx: ReportCtx) => void>;
}

export const PAGE = { width: 595.28, height: 841.89 };
export const MARGIN = 48;
export const CONTENT = PAGE.width - MARGIN * 2;
const FOOTER_H = 40;

export const INK = rgb(0.067, 0.094, 0.153);
export const MUTED = rgb(0.42, 0.45, 0.5);
export const LINE = rgb(0.9, 0.91, 0.93);
export const SOFT = rgb(0.965, 0.969, 0.976);
export const GREEN = rgb(0.016, 0.471, 0.341);
export const AMBER = rgb(0.851, 0.467, 0.024);
export const RED = rgb(0.725, 0.11, 0.11);
export const WHITE = rgb(1, 1, 1);

export function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
	const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
	if (!match) return null;
	const value = Number.parseInt(match[1], 16);
	return { r: ((value >> 16) & 255) / 255, g: ((value >> 8) & 255) / 255, b: (value & 255) / 255 };
}

/** WCAG relative luminance, to pick white or dark text on the agency's color. */
export function luminance(c: { r: number; g: number; b: number }): number {
	const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
	return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

/** A tint of `c` towards white, for soft fills in the agency's color. */
function tint(c: { r: number; g: number; b: number }, amount: number): Color {
	return rgb(c.r + (1 - c.r) * amount, c.g + (1 - c.g) * amount, c.b + (1 - c.b) * amount);
}

function copy(locale: ReportLocale) {
	return (fr: string, en: string) => (locale === "fr" ? fr : en);
}

function numberFormat(locale: ReportLocale, digits = 0) {
	return new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-US", { maximumFractionDigits: digits });
}

export function formatPct(locale: ReportLocale, value: number | null): string {
	if (value === null) return "—";
	const n = numberFormat(locale).format(value * 100);
	return locale === "fr" ? `${n} %` : `${n}%`;
}

export function formatDelta(locale: ReportLocale, delta: number | null): string {
	if (delta === null) return "—";
	if (delta === 0) return locale === "fr" ? "stable" : "steady";
	const n = numberFormat(locale, 1).format(Math.abs(delta));
	return `${delta > 0 ? "+" : "-"}${n} pt${Math.abs(delta) >= 2 ? "s" : ""}`;
}

export function formatDate(locale: ReportLocale, date: Date): string {
	return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", { dateStyle: "long", timeZone: "UTC" }).format(
		date,
	);
}

/** Typographic characters a font may lack, and the plain ones that stand in for them. */
const FALLBACKS: Record<string, string> = {
	"\u202f": " ",
	"\u00a0": " ",
	"\u2212": "-",
	"\u2019": "'",
	"\u2018": "'",
	"\u00ab": '"',
	"\u00bb": '"',
	"\u201c": '"',
	"\u201d": '"',
};

/** Drops what the embedded font can't draw, rather than failing the whole report on one emoji. */
export function makeSanitizer(font: PDFFont) {
	const supported = new Set(font.getCharacterSet());
	const keep = (ch: string) => supported.has(ch.codePointAt(0) ?? 0);
	return (text: string) =>
		Array.from(text.normalize("NFC"))
			.map((ch) => (keep(ch) ? ch : (FALLBACKS[ch] ?? "")))
			.join("");
}

/** Cuts a word wider than the column into hyphenated pieces; returns the pieces and what is left. */
function breakWord(word: string, measure: (s: string) => number, maxWidth: number): { pieces: string[]; rest: string } {
	const pieces: string[] = [];
	let rest = word;
	while (measure(rest) > maxWidth && rest.length > 1) {
		let cut = rest.length - 1;
		while (cut > 1 && measure(`${rest.slice(0, cut)}-`) > maxWidth) cut -= 1;
		pieces.push(`${rest.slice(0, cut)}-`);
		rest = rest.slice(cut);
	}
	return { pieces, rest };
}

function wrapParagraph(paragraph: string, measure: (s: string) => number, maxWidth: number): string[] {
	const lines: string[] = [];
	let line = "";
	for (const word of paragraph.split(/\s+/).filter(Boolean)) {
		const candidate = line ? `${line} ${word}` : word;
		if (measure(candidate) <= maxWidth) {
			line = candidate;
			continue;
		}
		if (line) lines.push(line);
		const { pieces, rest } = breakWord(word, measure, maxWidth);
		lines.push(...pieces);
		line = rest;
	}
	lines.push(line);
	return lines;
}

export function wrapText(text: string, measure: (s: string) => number, maxWidth: number): string[] {
	return text.split("\n").flatMap((paragraph) => wrapParagraph(paragraph, measure, maxWidth));
}

export interface ReportCtx {
	doc: PDFDocument;
	regular: PDFFont;
	bold: PDFFont;
	clean: (s: string) => string;
	accent: Color;
	accentRaw: { r: number; g: number; b: number };
	onAccent: Color;
	logo: PDFImage | null;
	input: ClientReportInput;
	t: (fr: string, en: string) => string;
	pages: PDFPage[];
	page: PDFPage;
	y: number;
}

interface TextOptions {
	x?: number;
	size?: number;
	font?: PDFFont;
	color?: Color;
	maxWidth?: number;
	lineGap?: number;
	align?: "left" | "right" | "center";
}

export function newPage(ctx: ReportCtx): void {
	ctx.page = ctx.doc.addPage([PAGE.width, PAGE.height]);
	ctx.pages.push(ctx.page);
	ctx.y = PAGE.height - MARGIN;
}

export function ensureSpace(ctx: ReportCtx, height: number): void {
	if (ctx.y - height < MARGIN + FOOTER_H) {
		newPage(ctx);
		pageHeader(ctx);
	}
}

/** Moves the writing position down by `dy` points (up when negative). */
export function advance(ctx: ReportCtx, dy: number): void {
	ctx.y -= dy;
}

/** Puts the writing position at `y`. */
export function moveTo(ctx: ReportCtx, y: number): void {
	ctx.y = y;
}

/** Draws text at the cursor and moves the cursor below it. Returns the height used. */
export function text(ctx: ReportCtx, value: string, options: TextOptions = {}): number {
	const size = options.size ?? 10;
	const font = options.font ?? ctx.regular;
	const x = options.x ?? MARGIN;
	const maxWidth = options.maxWidth ?? CONTENT - (x - MARGIN);
	const leading = size * 1.35 + (options.lineGap ?? 0);
	const lines = wrapText(ctx.clean(value), (s) => font.widthOfTextAtSize(s, size), maxWidth);
	for (const line of lines) {
		ensureSpace(ctx, leading);
		const width = font.widthOfTextAtSize(line, size);
		const dx = options.align === "right" ? maxWidth - width : options.align === "center" ? (maxWidth - width) / 2 : 0;
		ctx.page.drawText(line, { x: x + dx, y: ctx.y - size, size, font, color: options.color ?? INK });
		ctx.y -= leading;
	}
	return lines.length * leading;
}

/** Text at a fixed spot, without touching the cursor. */
export function label(
	ctx: ReportCtx,
	value: string,
	x: number,
	y: number,
	options: {
		size?: number;
		font?: PDFFont;
		color?: Color;
		maxWidth?: number;
		align?: "left" | "right" | "center";
	} = {},
): void {
	const size = options.size ?? 9;
	const font = options.font ?? ctx.regular;
	let line = ctx.clean(value);
	if (options.maxWidth) {
		while (line.length > 1 && font.widthOfTextAtSize(line, size) > options.maxWidth) line = `${line.slice(0, -2)}…`;
		if (!new Set(font.getCharacterSet()).has(0x2026)) line = line.replaceAll("…", "...");
	}
	const width = font.widthOfTextAtSize(line, size);
	const dx = options.align === "right" ? -width : options.align === "center" ? -width / 2 : 0;
	ctx.page.drawText(line, { x: x + dx, y, size, font, color: options.color ?? INK });
}

export function heading(ctx: ReportCtx, title: string, subtitle?: string): void {
	ensureSpace(ctx, 60);
	ctx.y -= 8;
	ctx.page.drawRectangle({ x: MARGIN, y: ctx.y - 16, width: 4, height: 16, color: ctx.accent });
	label(ctx, title, MARGIN + 12, ctx.y - 13, { size: 14, font: ctx.bold });
	ctx.y -= 24;
	if (subtitle) text(ctx, subtitle, { size: 9, color: MUTED });
	ctx.y -= 8;
}

export function pageHeader(ctx: ReportCtx): void {
	const { page } = ctx;
	const name = ctx.input.branding.agencyName || "Mentazia";
	label(ctx, name, MARGIN, PAGE.height - 30, { size: 8, font: ctx.bold, color: MUTED });
	label(ctx, `${ctx.input.brand.name} · ${reportTitle(ctx.input)}`, PAGE.width - MARGIN, PAGE.height - 30, {
		size: 8,
		color: MUTED,
		align: "right",
	});
	page.drawLine({
		start: { x: MARGIN, y: PAGE.height - 38 },
		end: { x: PAGE.width - MARGIN, y: PAGE.height - 38 },
		thickness: 0.5,
		color: LINE,
	});
	ctx.y = PAGE.height - 58;
}

export function footers(ctx: ReportCtx): void {
	const { branding } = ctx.input;
	const total = ctx.pages.length;
	const contact = [branding.agencyName || "Mentazia", branding.website, branding.contactEmail]
		.filter(Boolean)
		.join(" · ");
	ctx.pages.forEach((page, index) => {
		ctx.page = page;
		page.drawLine({ start: { x: MARGIN, y: 34 }, end: { x: PAGE.width - MARGIN, y: 34 }, thickness: 0.5, color: LINE });
		label(ctx, contact, MARGIN, 20, { size: 7.5, color: MUTED, maxWidth: CONTENT * 0.6 });
		const right = [
			branding.poweredBy ? ctx.t("Propulsé par Mentazia", "Powered by Mentazia") : "",
			`${index + 1} / ${total}`,
		]
			.filter(Boolean)
			.join("   ");
		label(ctx, right, PAGE.width - MARGIN, 20, { size: 7.5, color: MUTED, align: "right" });
		if (branding.footerNote && index === total - 1) {
			label(ctx, branding.footerNote, MARGIN, 44, { size: 7, color: MUTED, maxWidth: CONTENT });
		}
	});
}

/** An open ring filled to `score`%, with the number and grade inside. */
function scoreRing(ctx: ReportCtx, cx: number, cy: number, radius: number, score: number, grade: string, color: Color) {
	const { page } = ctx;
	page.drawCircle({ x: cx, y: cy, size: radius, borderColor: LINE, borderWidth: 10 });
	const fraction = Math.max(0, Math.min(1, score / 100));
	if (fraction > 0) {
		// drawSvgPath draws from (x, y) with the SVG y axis pointing down.
		const steps = Math.max(2, Math.round(120 * fraction));
		const points: string[] = [];
		for (let i = 0; i <= steps; i++) {
			const angle = -Math.PI / 2 + 2 * Math.PI * fraction * (i / steps);
			points.push(`${(radius * Math.cos(angle)).toFixed(2)} ${(radius * Math.sin(angle)).toFixed(2)}`);
		}
		page.drawSvgPath(`M ${points.join(" L ")}`, {
			x: cx,
			y: cy,
			borderColor: color,
			borderWidth: 10,
			borderLineCap: 1,
		});
	}
	const number = String(Math.round(score));
	const size = radius * 0.72;
	label(ctx, number, cx, cy - size * 0.28, { size, font: ctx.bold, align: "center" });
	label(ctx, `${ctx.t("Note", "Grade")} ${grade}`, cx, cy - radius * 0.62, {
		size: 9,
		font: ctx.bold,
		color: MUTED,
		align: "center",
	});
}

function gradeColor(grade: string): Color {
	if (grade === "A" || grade === "B") return GREEN;
	if (grade === "C") return AMBER;
	return RED;
}

export function deltaColor(delta: number | null): Color {
	if (delta === null || delta === 0) return MUTED;
	return delta > 0 ? GREEN : RED;
}

export function kpiTile(
	ctx: ReportCtx,
	x: number,
	y: number,
	w: number,
	h: number,
	title: string,
	value: string,
	sub: string,
	subColor: Color,
) {
	ctx.page.drawRectangle({ x, y, width: w, height: h, color: SOFT, borderColor: LINE, borderWidth: 0.5 });
	label(ctx, title.toUpperCase(), x + 12, y + h - 20, { size: 7, font: ctx.bold, color: MUTED, maxWidth: w - 24 });
	label(ctx, value, x + 12, y + h - 48, { size: 22, font: ctx.bold, maxWidth: w - 24 });
	label(ctx, sub, x + 12, y + 12, { size: 8, color: subColor, maxWidth: w - 24 });
}

function sentimentShare(comparison: PeriodComparison) {
	const s = comparison.current.sentiment;
	return s.assessed > 0 ? s.positive / s.assessed : null;
}

function visibilitySentence(input: ClientReportInput): string {
	const t = copy(input.locale);
	const { comparison: c, brand, locale } = input;
	const base = t(
		`Sur les ${input.period.days} derniers jours, ${brand.name} apparaît dans ${formatPct(locale, c.current.visibility)} des ${numberFormat(locale).format(c.current.runs)} réponses IA analysées`,
		`Over the last ${input.period.days} days, ${brand.name} appears in ${formatPct(locale, c.current.visibility)} of the ${numberFormat(locale).format(c.current.runs)} AI answers analyzed`,
	);
	if (c.visibilityDelta === null) return `${base}.`;
	return (
		base +
		t(
			` (${formatDelta(locale, c.visibilityDelta)} par rapport à la période précédente).`,
			` (${formatDelta(locale, c.visibilityDelta)} versus the previous period).`,
		)
	);
}

function enginesSentence(input: ClientReportInput): string | null {
	const t = copy(input.locale);
	const models = input.comparison.current.models;
	const best = models[0];
	const worst = models.at(-1);
	if (!best || !worst || best.model === worst.model) return null;
	const bestText = `${getModelMeta(best.model).label} (${formatPct(input.locale, best.visibility)})`;
	const worstText = `${getModelMeta(worst.model).label} (${formatPct(input.locale, worst.visibility)})`;
	return t(
		`Le meilleur moteur est ${bestText} ; le plus faible, ${worstText}.`,
		`The strongest engine is ${bestText}; the weakest is ${worstText}.`,
	);
}

function leaderSentence(input: ClientReportInput): string | null {
	const t = copy(input.locale);
	const leader = input.comparison.current.shareOfVoice[0];
	if (!leader || leader.runs === 0) return null;
	const share = formatPct(input.locale, leader.share);
	if (leader.isBrand) {
		return t(
			`${input.brand.name} est le nom le plus cité de sa catégorie (${share} de part de voix).`,
			`${input.brand.name} is the most-mentioned name in its category (${share} share of voice).`,
		);
	}
	return t(
		`${leader.name} est aujourd’hui le nom le plus cité de la catégorie (${share} de part de voix).`,
		`${leader.name} is currently the most-mentioned name in the category (${share} share of voice).`,
	);
}

function auditSentence(input: ClientReportInput): string | null {
	const t = copy(input.locale);
	if (!input.audit) return null;
	const { score } = input.audit;
	const failing = input.audit.rows.filter((row) => row.status === "fail").length;
	if (failing === 0) {
		return t(
			`L’audit technique du site obtient ${score}/100, sans point bloquant.`,
			`The site’s technical audit scores ${score}/100 with no blocking issue.`,
		);
	}
	const plural = failing > 1 ? "s" : "";
	return t(
		`L’audit technique du site obtient ${score}/100 et relève ${failing} point${plural} bloquant${plural} à corriger en priorité.`,
		`The site’s technical audit scores ${score}/100 and flags ${failing} blocking issue${plural} to fix first.`,
	);
}

/** Plain-language opening paragraph, written from the numbers. */
export function executiveSummary(input: ClientReportInput): string {
	const t = copy(input.locale);
	if (input.comparison.current.runs === 0) {
		return t(
			`Aucune réponse IA n’a encore été analysée pour ${input.brand.name} sur la période. Le suivi démarre : les premiers chiffres apparaîtront dans quelques jours.`,
			`No AI answers have been analyzed for ${input.brand.name} in this period yet. Tracking has started: the first figures will appear within a few days.`,
		);
	}
	return [visibilitySentence(input), enginesSentence(input), leaderSentence(input), auditSentence(input)]
		.filter((part): part is string => part !== null)
		.join(" ");
}

/** Ordered actions: blocking audit fixes first, then the prompts where the brand is absent, then weak engines. */
export function actionPlan(input: ClientReportInput): string[] {
	const t = copy(input.locale);
	const actions: string[] = [];
	const rows = [...(input.audit?.rows ?? [])].sort(
		(a, b) => (a.status === "fail" ? 0 : 1) - (b.status === "fail" ? 0 : 1) || b.weight - a.weight,
	);
	for (const row of rows.filter((r) => r.status !== "pass").slice(0, 3)) {
		actions.push(input.locale === "fr" ? `${row.title} : ${row.fix}` : `${row.title}: ${row.fix}`);
	}
	for (const gap of input.comparison.current.gaps.slice(0, 2)) {
		actions.push(
			t(
				`Publier un contenu qui répond directement à « ${gap.value} » (présence actuelle : ${formatPct(input.locale, gap.visibility)}), avec des données chiffrées et des sources que les IA peuvent citer.`,
				`Publish content that directly answers "${gap.value}" (current presence: ${formatPct(input.locale, gap.visibility)}), with figures and sources AI assistants can cite.`,
			),
		);
	}
	const weak = input.comparison.current.models.filter((m) => m.visibility !== null && m.visibility < 0.2).slice(0, 1);
	for (const model of weak) {
		actions.push(
			t(
				`Renforcer la présence sur ${getModelMeta(model.model).label} (${formatPct(input.locale, model.visibility)}) : être cité par les sources que ce moteur consulte (comparatifs, annuaires, presse spécialisée).`,
				`Build presence on ${getModelMeta(model.model).label} (${formatPct(input.locale, model.visibility)}): get cited by the sources that engine reads (comparisons, directories, trade press).`,
			),
		);
	}
	if (actions.length === 0) {
		actions.push(
			t(
				"Maintenir le rythme de publication et suivre l’évolution chaque semaine : aucun point faible majeur n’est relevé.",
				"Keep publishing at the same pace and track progress weekly: no major weak spot stands out.",
			),
		);
	}
	return actions;
}

/** Returns the y the title block starts at, below the logo or the agency name. */
function coverIdentity(ctx: ReportCtx): number {
	const { page } = ctx;
	if (!ctx.logo) {
		label(ctx, ctx.input.branding.agencyName || "Mentazia", MARGIN, PAGE.height - 60, {
			size: 16,
			font: ctx.bold,
			color: ctx.onAccent,
		});
		return PAGE.height - 100;
	}
	const scale = Math.min(150 / ctx.logo.width, 44 / ctx.logo.height);
	const w = ctx.logo.width * scale;
	const h = ctx.logo.height * scale;
	// A white plate keeps any logo legible on any brand color.
	page.drawRectangle({ x: MARGIN - 8, y: PAGE.height - 48 - h - 8, width: w + 16, height: h + 16, color: WHITE });
	page.drawImage(ctx.logo, { x: MARGIN, y: PAGE.height - 48 - h, width: w, height: h });
	return PAGE.height - 48 - h - 36;
}

function coverTitle(ctx: ReportCtx, titleY: number): void {
	const { input, t } = ctx;
	label(ctx, t("RAPPORT DE VISIBILITÉ IA", "AI VISIBILITY REPORT"), MARGIN, titleY, {
		size: 9,
		font: ctx.bold,
		color: ctx.onAccent,
	});
	label(ctx, input.brand.name, MARGIN, titleY - 34, {
		size: 28,
		font: ctx.bold,
		color: ctx.onAccent,
		maxWidth: CONTENT,
	});
	const range = `${formatDate(input.locale, input.period.from)} – ${formatDate(input.locale, new Date(input.period.to.getTime() - 1))}`;
	label(ctx, range, MARGIN, titleY - 56, { size: 10, color: ctx.onAccent });
}

function positionTile(ctx: ReportCtx): [string, string, string, Color] {
	const { input, t } = ctx;
	const c = input.comparison;
	const value =
		c.current.averagePosition === null ? "—" : numberFormat(input.locale, 1).format(c.current.averagePosition);
	const delta = c.positionDelta;
	if (delta === null)
		return [t("Position moyenne", "Average position"), value, t("rang dans les listes", "rank in lists"), MUTED];
	if (delta === 0) return [t("Position moyenne", "Average position"), value, t("stable", "steady"), MUTED];
	const sub = `${delta > 0 ? "+" : ""}${numberFormat(input.locale, 1).format(delta)} ${t("rang", "rank")}`;
	// A lower rank number is better.
	return [t("Position moyenne", "Average position"), value, sub, delta < 0 ? GREEN : RED];
}

function coverTiles(ctx: ReportCtx, top: number): void {
	const { input, t } = ctx;
	const c = input.comparison;
	const brandVoice = c.current.shareOfVoice.find((e) => e.isBrand);
	const competitors = c.current.shareOfVoice.length - 1;
	const tiles: Array<[string, string, string, Color]> = [
		[
			t("Visibilité", "Visibility"),
			formatPct(input.locale, c.current.visibility),
			`${formatDelta(input.locale, c.visibilityDelta)} ${t("vs période préc.", "vs prior period")}`,
			deltaColor(c.visibilityDelta),
		],
		[
			t("Part de voix", "Share of voice"),
			formatPct(input.locale, brandVoice?.share ?? null),
			t(`${competitors} concurrents suivis`, `${competitors} competitors tracked`),
			MUTED,
		],
		positionTile(ctx),
		[
			t("Sentiment positif", "Positive sentiment"),
			formatPct(input.locale, sentimentShare(c)),
			t(`${c.current.sentiment.assessed} mentions évaluées`, `${c.current.sentiment.assessed} mentions assessed`),
			MUTED,
		],
	];
	const tilesX = MARGIN + 150;
	const tileW = (PAGE.width - MARGIN - tilesX - 10) / 2;
	const tileH = 78;
	tiles.forEach(([title, value, sub, color], index) => {
		const x = tilesX + (index % 2) * (tileW + 10);
		const y = top - tileH - Math.floor(index / 2) * (tileH + 10);
		kpiTile(ctx, x, y, tileW, tileH, title, value, sub, color);
	});
	ctx.y = top - 2 * tileH - 50;
}

/** The watch-list line for an alert, and the color of its bullet. */
function alertLine(ctx: ReportCtx, alert: DigestAlert): [string, Color] {
	const { t, input } = ctx;
	const delta = formatDelta(input.locale, alert.delta);
	const model = getModelMeta(alert.subject ?? "").label;
	switch (alert.kind) {
		case "overtaken":
			return [
				t(
					`${alert.subject} est désormais cité plus souvent que ${input.brand.name}.`,
					`${alert.subject} is now mentioned more often than ${input.brand.name}.`,
				),
				AMBER,
			];
		case "model-drop":
			return [t(`Recul sur ${model} : ${delta}.`, `Losing ground on ${model}: ${delta}.`), RED];
		case "negative-rise":
			return [t(`Hausse des mentions négatives : ${delta}.`, `Negative mentions up: ${delta}.`), AMBER];
		case "visibility-drop":
			return [t(`Visibilité en baisse : ${delta}.`, `Visibility down: ${delta}.`), RED];
		case "visibility-rise":
			return [t(`Visibilité en hausse : ${delta}.`, `Visibility up: ${delta}.`), GREEN];
	}
}

function cover(ctx: ReportCtx): void {
	const { input, t } = ctx;
	const bandH = 210;
	ctx.page.drawRectangle({ x: 0, y: PAGE.height - bandH, width: PAGE.width, height: bandH, color: ctx.accent });
	coverTitle(ctx, coverIdentity(ctx));

	const top = PAGE.height - bandH - 30;
	if (input.geo) {
		scoreRing(ctx, MARGIN + 62, top - 72, 56, input.geo.score, input.geo.grade, gradeColor(input.geo.grade));
		label(ctx, t("Score GEO", "GEO score"), MARGIN + 62, top - 152, { size: 10, font: ctx.bold, align: "center" });
		label(ctx, t("visibilité IA + audit technique", "AI visibility + technical audit"), MARGIN + 62, top - 165, {
			size: 7.5,
			color: MUTED,
			align: "center",
		});
	}
	coverTiles(ctx, top);

	heading(ctx, t("Synthèse", "Summary"));
	text(ctx, executiveSummary(input), { size: 10.5, lineGap: 2 });

	if (input.comparison.alerts.length > 0) {
		ctx.y -= 10;
		heading(ctx, t("À surveiller", "Watch list"));
		for (const alert of input.comparison.alerts) {
			const [line, color] = alertLine(ctx, alert);
			bullet(ctx, line, color);
		}
	}
}

export function bullet(ctx: ReportCtx, value: string, color: Color = INK): void {
	ensureSpace(ctx, 16);
	ctx.page.drawCircle({ x: MARGIN + 4, y: ctx.y - 6, size: 2.5, color });
	text(ctx, value, { x: MARGIN + 14, size: 10 });
	ctx.y -= 3;
}

/** Horizontal bars, one row per entry; `marker` draws the previous period as a tick. */
function bars(
	ctx: ReportCtx,
	rows: Array<{
		name: string;
		value: number;
		display: string;
		marker?: number | null;
		highlight?: boolean;
		sub?: string;
	}>,
	scaleMax = 1,
): void {
	const labelW = 150;
	const valueW = 70;
	const barW = CONTENT - labelW - valueW - 10;
	const rowH = 22;
	for (const row of rows) {
		ensureSpace(ctx, rowH);
		const y = ctx.y - rowH + 6;
		label(ctx, row.name, MARGIN, y + 3, {
			size: 9,
			font: row.highlight ? ctx.bold : ctx.regular,
			maxWidth: labelW - 8,
		});
		ctx.page.drawRectangle({ x: MARGIN + labelW, y, width: barW, height: 10, color: SOFT });
		const w = Math.max(0, Math.min(1, row.value / scaleMax)) * barW;
		if (w > 0) {
			ctx.page.drawRectangle({
				x: MARGIN + labelW,
				y,
				width: w,
				height: 10,
				color: row.highlight ? ctx.accent : tint(ctx.accentRaw, 0.55),
			});
		}
		if (row.marker !== undefined && row.marker !== null) {
			const mx = MARGIN + labelW + Math.max(0, Math.min(1, row.marker / scaleMax)) * barW;
			ctx.page.drawLine({ start: { x: mx, y: y - 3 }, end: { x: mx, y: y + 13 }, thickness: 1.5, color: INK });
		}
		label(ctx, row.display, PAGE.width - MARGIN, y + 1, { size: 9, font: ctx.bold, align: "right" });
		if (row.sub) label(ctx, row.sub, PAGE.width - MARGIN, y - 8, { size: 7, align: "right", color: MUTED });
		ctx.y -= rowH;
	}
}

function enginesPage(ctx: ReportCtx): void {
	const { t, input } = ctx;
	const c = input.comparison;
	newPage(ctx);
	pageHeader(ctx);
	heading(
		ctx,
		t("Visibilité par moteur IA", "Visibility by AI engine"),
		t(
			"Part des réponses de chaque assistant qui citent la marque. Le trait noir marque la période précédente.",
			"Share of each assistant’s answers that mention the brand. The black tick marks the previous period.",
		),
	);
	if (c.modelDeltas.length === 0) {
		text(ctx, t("Pas encore de réponses sur la période.", "No answers in this period yet."), { color: MUTED });
	} else {
		const runsByModel = new Map(c.current.models.map((m) => [m.model, m.runs]));
		bars(
			ctx,
			c.modelDeltas.map((row) => ({
				name: getModelMeta(row.model).label,
				value: row.current ?? 0,
				display: formatPct(input.locale, row.current),
				marker: row.previous,
				highlight: true,
				sub: `${formatDelta(input.locale, row.delta)} · ${runsByModel.get(row.model) ?? 0} ${t("rép.", "ans.")}`,
			})),
		);
	}

	ctx.y -= 16;
	heading(
		ctx,
		t("Part de voix face aux concurrents", "Share of voice against competitors"),
		t(
			"Parmi les réponses qui citent au moins un acteur suivi, la part qui revient à chacun.",
			"Among answers naming at least one tracked company, the share that goes to each.",
		),
	);
	const voices = c.current.shareOfVoice.filter((e) => e.runs > 0 || e.isBrand).slice(0, 8);
	const maxShare = Math.max(0.0001, ...voices.map((e) => e.share));
	bars(
		ctx,
		voices.map((e) => ({
			name: e.name,
			value: e.share,
			display: formatPct(input.locale, e.share),
			highlight: e.isBrand,
		})),
		maxShare,
	);

	ctx.y -= 16;
	heading(
		ctx,
		t("Sources les plus citées par les IA", "Sources AI cites most"),
		t(
			"Les sites sur lesquels les assistants s’appuient pour répondre : y être présent augmente vos chances d’être recommandé.",
			"The sites assistants rely on to answer: being present there raises your chances of being recommended.",
		),
	);
	if (c.current.topDomains.length === 0) {
		text(ctx, t("Aucune citation relevée sur la période.", "No citations recorded in this period."), { color: MUTED });
	} else {
		const maxCitations = Math.max(...c.current.topDomains.map((d) => d.citations));
		bars(
			ctx,
			c.current.topDomains.map((d) => ({
				name: d.domain,
				value: d.citations,
				display: numberFormat(input.locale).format(d.citations),
				highlight: input.brand.website.includes(d.domain),
			})),
			maxCitations,
		);
	}
}

function promptsPage(ctx: ReportCtx): void {
	const { t, input } = ctx;
	const c = input.comparison;
	newPage(ctx);
	pageHeader(ctx);
	heading(
		ctx,
		t("Opportunités : là où la marque est absente", "Opportunities: where the brand is missing"),
		t(
			"Questions suivies auxquelles les IA répondent sans citer la marque, ou rarement.",
			"Tracked questions AI answers without mentioning the brand, or rarely.",
		),
	);
	if (c.current.gaps.length === 0) {
		text(
			ctx,
			t(
				"Aucune question faible : la marque est bien présente partout.",
				"No weak question: the brand shows up everywhere.",
			),
			{
				color: MUTED,
			},
		);
	}
	for (const gap of c.current.gaps) promptRow(ctx, gap.value, gap.visibility, gap.runs, RED);

	ctx.y -= 12;
	heading(
		ctx,
		t("Points forts", "Strengths"),
		t(
			"Les questions où la marque est le plus souvent recommandée.",
			"The questions where the brand is recommended most.",
		),
	);
	if (c.current.wins.length === 0) {
		text(ctx, t("Pas encore de question gagnée nettement.", "No clearly won question yet."), { color: MUTED });
	}
	for (const win of c.current.wins) promptRow(ctx, win.value, win.visibility, win.runs, GREEN);

	ctx.y -= 12;
	heading(ctx, t("Plan d’action recommandé", "Recommended action plan"));
	actionPlan(input).forEach((action, index) => {
		ensureSpace(ctx, 30);
		const top = ctx.y;
		ctx.page.drawCircle({ x: MARGIN + 9, y: top - 8, size: 9, color: ctx.accent });
		label(ctx, String(index + 1), MARGIN + 9, top - 11.5, {
			size: 9,
			font: ctx.bold,
			color: ctx.onAccent,
			align: "center",
		});
		text(ctx, action, { x: MARGIN + 26, size: 10, lineGap: 1 });
		ctx.y -= 6;
	});
}

function quote(locale: ReportLocale, value: string): string {
	return locale === "fr" ? `« ${value} »` : `“${value}”`;
}

function promptRow(ctx: ReportCtx, value: string, visibility: number, runs: number, color: Color) {
	ensureSpace(ctx, 30);
	const top = ctx.y;
	const valueW = 80;
	ctx.y -= 2;
	text(ctx, quote(ctx.input.locale, value), {
		size: 10,
		maxWidth: CONTENT - valueW,
	});
	label(ctx, formatPct(ctx.input.locale, visibility), PAGE.width - MARGIN, top - 12, {
		size: 11,
		font: ctx.bold,
		color,
		align: "right",
	});
	label(ctx, `${runs} ${ctx.t("réponses", "answers")}`, PAGE.width - MARGIN, top - 23, {
		size: 7,
		color: MUTED,
		align: "right",
	});
	ctx.y = Math.min(ctx.y, top - 28);
	ctx.page.drawLine({
		start: { x: MARGIN, y: ctx.y + 4 },
		end: { x: PAGE.width - MARGIN, y: ctx.y + 4 },
		thickness: 0.5,
		color: LINE,
	});
	ctx.y -= 6;
}

function auditPage(ctx: ReportCtx): void {
	const { t, input } = ctx;
	const audit = input.audit;
	if (!audit) return;
	newPage(ctx);
	pageHeader(ctx);
	heading(
		ctx,
		t("Audit technique : le site est-il lisible par les IA ?", "Technical audit: can AI read the site?"),
		`${audit.url} · ${t("score", "score")} ${audit.score}/100 · ${t("note", "grade")} ${audit.grade}`,
	);
	const statusText = { pass: t("OK", "Pass"), warn: t("À améliorer", "Improve"), fail: t("Bloquant", "Blocking") };
	const statusColor = { pass: GREEN, warn: AMBER, fail: RED };
	const order = { fail: 0, warn: 1, pass: 2 };
	const rows = [...audit.rows].sort((a, b) => order[a.status] - order[b.status] || b.weight - a.weight);
	for (const row of rows) {
		ensureSpace(ctx, 36);
		const top = ctx.y;
		const pillW = 62;
		ctx.page.drawRectangle({ x: MARGIN, y: top - 14, width: pillW, height: 14, color: statusColor[row.status] });
		label(ctx, statusText[row.status], MARGIN + pillW / 2, top - 10.5, {
			size: 7,
			font: ctx.bold,
			color: WHITE,
			align: "center",
		});
		label(ctx, row.title, MARGIN + pillW + 10, top - 11, { size: 10, font: ctx.bold, maxWidth: CONTENT - pillW - 10 });
		ctx.y = top - 18;
		if (row.finding) text(ctx, row.finding, { x: MARGIN + pillW + 10, size: 8.5, color: MUTED });
		if (row.status !== "pass" && row.fix) text(ctx, `→ ${row.fix}`, { x: MARGIN + pillW + 10, size: 8.5 });
		ctx.y -= 6;
		ctx.page.drawLine({
			start: { x: MARGIN, y: ctx.y + 3 },
			end: { x: PAGE.width - MARGIN, y: ctx.y + 3 },
			thickness: 0.5,
			color: LINE,
		});
		ctx.y -= 4;
	}
}

function methodology(ctx: ReportCtx): void {
	const { t, input } = ctx;
	ctx.y -= 10;
	heading(ctx, t("Méthodologie", "Methodology"));
	text(
		ctx,
		t(
			`Chaque jour, les questions suivies sont posées aux assistants IA sélectionnés, plusieurs fois, et chaque réponse est analysée : la marque est-elle citée, à quel rang, sur quel ton, et quelles sources sont mises en avant. Les questions qui contiennent le nom de la marque sont exclues des chiffres pour ne pas les gonfler. Rapport généré le ${formatDate(input.locale, input.generatedAt)}.`,
			`Every day, the tracked questions are asked to the selected AI assistants, several times, and each answer is analyzed: is the brand mentioned, at what rank, in what tone, and which sources are cited. Questions that contain the brand’s name are left out of the figures so they don’t inflate them. Report generated on ${formatDate(input.locale, input.generatedAt)}.`,
		),
		{ size: 8.5, color: MUTED },
	);
}

function reportTitle(input: ClientReportInput): string {
	return input.title ?? copy(input.locale)("Rapport de visibilité IA", "AI visibility report");
}

/** A new document with the report's fonts, colors and metadata, its first page blank. */
export async function createReportContext(input: ClientReportInput): Promise<ReportCtx> {
	const doc = await PDFDocument.create();
	doc.registerFontkit(fontkit);
	const [regular, bold] = await Promise.all([
		doc.embedFont(Buffer.from(POPPINS_REGULAR, "base64"), { subset: true }),
		doc.embedFont(Buffer.from(POPPINS_BOLD, "base64"), { subset: true }),
	]);
	const accentRaw = parseHexColor(input.branding.color) ?? { r: 0.263, g: 0.22, b: 0.792 };
	let logo: PDFImage | null = null;
	if (input.branding.logo) {
		try {
			logo =
				input.branding.logo.type === "png"
					? await doc.embedPng(input.branding.logo.bytes)
					: await doc.embedJpg(input.branding.logo.bytes);
		} catch {
			logo = null;
		}
	}
	const author = input.branding.agencyName || "Mentazia";
	const t = copy(input.locale);
	doc.setTitle(`${input.brand.name} · ${reportTitle(input)}`);
	doc.setAuthor(author);
	doc.setCreator(author);
	doc.setProducer(input.branding.poweredBy ? "Mentazia" : author);
	doc.setLanguage(input.locale === "fr" ? "fr-FR" : "en-US");
	doc.setCreationDate(input.generatedAt);

	const first = doc.addPage([PAGE.width, PAGE.height]);
	const ctx: ReportCtx = {
		doc,
		regular,
		bold,
		clean: makeSanitizer(regular),
		accent: rgb(accentRaw.r, accentRaw.g, accentRaw.b),
		accentRaw,
		onAccent: luminance(accentRaw) > 0.45 ? INK : WHITE,
		logo,
		input,
		t,
		pages: [first],
		page: first,
		y: PAGE.height - MARGIN,
	};

	return ctx;
}

export async function renderClientReport(input: ClientReportInput): Promise<Uint8Array> {
	const ctx = await createReportContext(input);
	cover(ctx);
	enginesPage(ctx);
	promptsPage(ctx);
	for (const section of input.extraSections ?? []) section(ctx);
	auditPage(ctx);
	methodology(ctx);
	footers(ctx);
	return await ctx.doc.save();
}
