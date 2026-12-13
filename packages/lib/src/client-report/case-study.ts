/** A case study as a one- or two-page PDF, in the client report's type and colors. */

import fontkit from "@pdf-lib/fontkit";
import { getModelMeta } from "@workspace/config/models";
import { type Color, PDFDocument, type PDFFont, type PDFPage, rgb } from "pdf-lib";
import type { CaseStudyData } from "../proof/case-study/build";
import {
	formatChange,
	formatDay,
	formatInterval,
	formatValue,
	type Locale,
	UNIT_NOTE,
} from "../proof/case-study/format";
import { POPPINS_BOLD, POPPINS_REGULAR } from "./fonts/index.generated";
import { makeSanitizer, wrapText } from "./render";

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = 48;
const CONTENT = PAGE.width - MARGIN * 2;
const INK = rgb(0.067, 0.094, 0.153);
const MUTED = rgb(0.42, 0.45, 0.5);
const LINE = rgb(0.9, 0.91, 0.93);
const ACCENT = rgb(0.263, 0.22, 0.792);
const BAND = rgb(0.875, 0.867, 0.973);

interface Ctx {
	doc: PDFDocument;
	page: PDFPage;
	y: number;
	regular: PDFFont;
	bold: PDFFont;
	clean: (text: string) => string;
	locale: Locale;
}

function t(ctx: Ctx, fr: string, en: string): string {
	return ctx.locale === "fr" ? fr : en;
}

function ensure(ctx: Ctx, height: number): void {
	if (ctx.y - height >= MARGIN + 24) return;
	ctx.page = ctx.doc.addPage([PAGE.width, PAGE.height]);
	ctx.y = PAGE.height - MARGIN;
}

function text(
	ctx: Ctx,
	value: string,
	options: { size?: number; font?: PDFFont; color?: Color; x?: number; width?: number; gap?: number } = {},
): void {
	const size = options.size ?? 10;
	const font = options.font ?? ctx.regular;
	const width = options.width ?? CONTENT;
	const lines = wrapText(ctx.clean(value), (s) => font.widthOfTextAtSize(s, size), width);
	for (const line of lines) {
		ensure(ctx, size + 4);
		ctx.page.drawText(line, { x: options.x ?? MARGIN, y: ctx.y - size, size, font, color: options.color ?? INK });
		ctx.y -= size + (options.gap ?? 4);
	}
}

function heading(ctx: Ctx, value: string): void {
	ensure(ctx, 40);
	ctx.y -= 14;
	text(ctx, value, { size: 13, font: ctx.bold, color: ACCENT, gap: 8 });
}

function metricsTable(ctx: Ctx, data: CaseStudyData): void {
	const columns = [MARGIN, MARGIN + 210, MARGIN + 300, MARGIN + 390];
	ensure(ctx, 30);
	const head = [
		t(ctx, "Mesure", "Measure"),
		t(ctx, "Avant", "Before"),
		t(ctx, "Après", "After"),
		t(ctx, "Écart", "Change"),
	];
	head.forEach((label, index) => {
		ctx.page.drawText(ctx.clean(label), {
			x: columns[index] ?? MARGIN,
			y: ctx.y - 9,
			size: 9,
			font: ctx.bold,
			color: MUTED,
		});
	});
	ctx.y -= 16;
	for (const metric of data.metrics) {
		ensure(ctx, 34);
		ctx.page.drawLine({
			start: { x: MARGIN, y: ctx.y },
			end: { x: MARGIN + CONTENT, y: ctx.y },
			thickness: 0.5,
			color: LINE,
		});
		const top = ctx.y - 13;
		const label = wrapText(ctx.clean(metric.label[ctx.locale]), (s) => ctx.regular.widthOfTextAtSize(s, 9.5), 200);
		label.forEach((line, index) => {
			ctx.page.drawText(line, { x: MARGIN, y: top - index * 12, size: 9.5, font: ctx.regular, color: INK });
		});
		const cells = [
			formatValue(metric, metric.before, ctx.locale),
			formatValue(metric, metric.after, ctx.locale),
			formatChange(metric, ctx.locale),
		];
		cells.forEach((cell, index) => {
			ctx.page.drawText(ctx.clean(cell), {
				x: columns[index + 1] ?? MARGIN,
				y: top,
				size: 10,
				font: ctx.bold,
				color: INK,
			});
		});
		const notes = [formatInterval(metric, "before", ctx.locale), formatInterval(metric, "after", ctx.locale)];
		notes.forEach((note, index) => {
			if (note) {
				ctx.page.drawText(ctx.clean(`${t(ctx, "IC 95 %", "95% CI")} ${note}`), {
					x: columns[index + 1] ?? MARGIN,
					y: top - 12,
					size: 7,
					font: ctx.regular,
					color: MUTED,
				});
			}
		});
		const unit = UNIT_NOTE[metric.unit][ctx.locale];
		if (unit)
			ctx.page.drawText(ctx.clean(unit), {
				x: columns[3] ?? MARGIN,
				y: top - 12,
				size: 7,
				font: ctx.regular,
				color: MUTED,
			});
		ctx.y -= Math.max(30, label.length * 12 + 8);
	}
}

/** Weekly visibility with its 95% band, and a dashed line at the first action. */
function chart(ctx: Ctx, data: CaseStudyData): void {
	if (data.weekly.length < 2) return;
	const height = 150;
	ensure(ctx, height + 40);
	const left = MARGIN + 30;
	const width = CONTENT - 40;
	const bottom = ctx.y - height;
	const times = data.weekly.map((point) => new Date(`${point.week}T00:00:00Z`).getTime());
	const t0 = Math.min(...times);
	const t1 = Math.max(...times);
	const max = Math.min(1, Math.max(0.1, ...data.weekly.map((point) => point.high)) * 1.1);
	const x = (time: number) => left + ((time - t0) / Math.max(1, t1 - t0)) * width;
	const y = (value: number) => bottom + (value / max) * height;
	for (const tick of [0, max / 2, max]) {
		ctx.page.drawLine({
			start: { x: left, y: y(tick) },
			end: { x: left + width, y: y(tick) },
			thickness: 0.4,
			color: LINE,
		});
		ctx.page.drawText(`${Math.round(tick * 100)}%`, {
			x: MARGIN,
			y: y(tick) - 3,
			size: 7,
			font: ctx.regular,
			color: MUTED,
		});
	}
	data.weekly.forEach((point, index) => {
		const xi = x(times[index] ?? t0);
		ctx.page.drawLine({
			start: { x: xi, y: y(point.low) },
			end: { x: xi, y: y(point.high) },
			thickness: 5,
			color: BAND,
		});
	});
	for (let index = 1; index < data.weekly.length; index++) {
		const a = data.weekly[index - 1];
		const b = data.weekly[index];
		if (!a || !b) continue;
		ctx.page.drawLine({
			start: { x: x(times[index - 1] ?? t0), y: y(a.visibility) },
			end: { x: x(times[index] ?? t0), y: y(b.visibility) },
			thickness: 2,
			color: ACCENT,
		});
	}
	data.weekly.forEach((point, index) => {
		ctx.page.drawCircle({ x: x(times[index] ?? t0), y: y(point.visibility), size: 2.5, color: ACCENT });
	});
	const pivot = new Date(`${data.periods.pivot}T00:00:00Z`).getTime();
	if (pivot >= t0 && pivot <= t1) {
		ctx.page.drawLine({
			start: { x: x(pivot), y: bottom },
			end: { x: x(pivot), y: bottom + height },
			thickness: 1.5,
			color: MUTED,
			dashArray: [6, 4],
		});
		ctx.page.drawText(ctx.clean(t(ctx, "Première action", "First action")), {
			x: x(pivot) + 4,
			y: bottom + height - 8,
			size: 7.5,
			font: ctx.regular,
			color: MUTED,
		});
	}
	ctx.page.drawText(ctx.clean(formatDay(data.weekly[0]?.week ?? "", ctx.locale)), {
		x: left,
		y: bottom - 12,
		size: 7,
		font: ctx.regular,
		color: MUTED,
	});
	const lastLabel = ctx.clean(formatDay(data.weekly.at(-1)?.week ?? "", ctx.locale));
	ctx.page.drawText(lastLabel, {
		x: left + width - ctx.regular.widthOfTextAtSize(lastLabel, 7),
		y: bottom - 12,
		size: 7,
		font: ctx.regular,
		color: MUTED,
	});
	ctx.y = bottom - 24;
	text(
		ctx,
		t(
			ctx,
			"Visibilité par semaine (bande : intervalle de confiance à 95 %).",
			"Weekly visibility (band: 95% confidence interval).",
		),
		{ size: 8, color: MUTED },
	);
}

function methodSection(ctx: Ctx, data: CaseStudyData, locale: Locale): void {
	heading(ctx, t(ctx, "Méthode et sources", "Method and Sources"));
	text(
		ctx,
		t(
			ctx,
			`Moteurs comparés : ${data.engines.map((m) => getModelMeta(m).label).join(", ") || "aucun"}.${data.excludedEngines.length > 0 ? ` Exclus car absents d’une des périodes : ${data.excludedEngines.map((m) => getModelMeta(m).label).join(", ")}.` : ""}`,
			`Engines compared: ${data.engines.map((m) => getModelMeta(m).label).join(", ") || "none"}.${data.excludedEngines.length > 0 ? ` Left out as missing from one period: ${data.excludedEngines.map((m) => getModelMeta(m).label).join(", ")}.` : ""}`,
		),
		{ size: 8.5, color: MUTED },
	);
	if (data.prompts !== undefined) {
		text(
			ctx,
			t(
				ctx,
				`Comparaison sur les ${data.prompts} questions suivies relevées sur les deux périodes ; intervalle et test d’écart calculés question par question (test apparié).`,
				`Compared on the ${data.prompts} tracked questions read in both periods; interval and test of the change computed question by question (paired test).`,
			),
			{ size: 8.5, color: MUTED },
		);
	}
	for (const metric of data.metrics)
		text(ctx, `${metric.label[locale]} : ${metric.source[locale]}`, { size: 8.5, color: MUTED });
	text(
		ctx,
		t(
			ctx,
			`Chiffres figés le ${formatDay(data.generatedAt.slice(0, 10), locale)}. Méthodologie : mentazia.com/methodologie.`,
			`Figures frozen on ${formatDay(data.generatedAt.slice(0, 10), locale)}. Methodology: mentazia.com/en/methodology.`,
		),
		{ size: 8.5, color: MUTED },
	);
}

export async function renderCaseStudyPdf(data: CaseStudyData, locale: Locale): Promise<Uint8Array> {
	const doc = await PDFDocument.create();
	doc.registerFontkit(fontkit);
	const [regular, bold] = await Promise.all([
		doc.embedFont(Buffer.from(POPPINS_REGULAR, "base64"), { subset: true }),
		doc.embedFont(Buffer.from(POPPINS_BOLD, "base64"), { subset: true }),
	]);
	doc.setTitle(data.headline[locale]);
	doc.setAuthor("Mentazia");
	doc.setLanguage(locale === "fr" ? "fr-FR" : "en-US");
	const ctx: Ctx = {
		doc,
		page: doc.addPage([PAGE.width, PAGE.height]),
		y: PAGE.height - MARGIN,
		regular,
		bold,
		clean: makeSanitizer(regular),
		locale,
	};

	text(ctx, t(ctx, "ÉTUDE DE CAS MENTAZIA", "MENTAZIA CASE STUDY"), { size: 8, font: bold, color: ACCENT });
	text(ctx, data.headline[locale], { size: 18, font: bold, gap: 6 });
	text(
		ctx,
		t(
			ctx,
			`Avant : ${formatDay(data.periods.before.from, locale)} – ${formatDay(data.periods.before.to, locale)} · Après : ${formatDay(data.periods.after.from, locale)} – ${formatDay(data.periods.after.to, locale)}`,
			`Before: ${formatDay(data.periods.before.from, locale)} – ${formatDay(data.periods.before.to, locale)} · After: ${formatDay(data.periods.after.from, locale)} – ${formatDay(data.periods.after.to, locale)}`,
		),
		{ size: 9, color: MUTED },
	);
	if (data.website) text(ctx, data.website, { size: 9, color: MUTED });
	ctx.y -= 8;
	for (const line of data.summary) text(ctx, line[locale], { size: 10.5, gap: 5 });

	if (!data.sufficient) {
		heading(ctx, t(ctx, "Données insuffisantes", "Not Enough Data"));
		for (const reason of data.insufficientReasons) text(ctx, `• ${reason[locale]}`);
	} else {
		heading(ctx, t(ctx, "Résultats", "Results"));
		metricsTable(ctx, data);
		heading(ctx, t(ctx, "Évolution", "Trend"));
		chart(ctx, data);
	}
	if (data.actions.length > 0) {
		heading(ctx, t(ctx, "Actions appliquées", "Applied Actions"));
		for (const action of data.actions)
			text(ctx, `${formatDay(action.date, locale)} · ${action.title[locale]}`, { size: 9.5 });
	}
	methodSection(ctx, data, locale);
	return doc.save();
}
