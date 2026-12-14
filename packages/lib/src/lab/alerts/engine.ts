/**
 * Alert rules, their channels and their log. A rule's findings are grouped into
 * one message per channel, each finding remembered under a dedupe key so it is
 * never sent twice, and a channel hears from a rule at most once per interval.
 */

import { randomBytes } from "node:crypto";
import { DEFAULT_APP_URL } from "@workspace/config/constants";
import { tl } from "@workspace/i18n";
import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { brandSegment } from "../../app-urls";
import { db } from "../../db/db";
import { brands, organization } from "../../db/schema";
import {
	type AlertChannel,
	type AlertChannelKind,
	type AlertRule,
	type AlertRuleKind,
	alertChannels,
	alertEvents,
	alertRules,
} from "../../db/schema-lab";
import { newErrorsSince } from "../../facts";
import { SEALED } from "../../sealed-contexts";
import { maskSecret, openSecret, sealSecret } from "../../secret-box";
import { describeWatchItem } from "../describe";
import { buildWatchReport, type WatchItem, type WatchKind, type WatchReport } from "../watch";
import { type DeliveryDeps, deliverAlert, validateChannelTarget } from "./deliver";
import type { AlertItem, AlertMessage } from "./messages";

export interface AlertDeps extends DeliveryDeps {
	now?: () => number;
	appUrl?: string;
	report?: (brandId: string, now: Date) => Promise<WatchReport>;
	accuracyErrors?: typeof newErrorsSince;
}

export interface Finding extends AlertItem {
	dedupeKey: string;
}

const HOUR_MS = 3_600_000;
const HOURS_PER_DAY = 24;
const DAY_MS = HOURS_PER_DAY * HOUR_MS;
/** Twice the threshold makes a drop important. */
const HIGH_DROP_FACTOR = 2;
const TEST_KEY_BYTES = 4;
const WEEK_DAYS = 7;
const PERCENT = 100;
const SECRET_BYTES = 32;
const ERROR_CHARS = 500;
export const DEFAULT_DROP_POINTS = 10;
const ANOMALY_KINDS: WatchKind[] = [
	"model-shift",
	"prompt-shift",
	"competitor-shift",
	"visibility-spike",
	"question-lost",
];

export function ruleLabel(kind: AlertRuleKind): string {
	const labels: Record<AlertRuleKind, string> = {
		"visibility-drop": tl("Chute de visibilité", "Visibility Drop"),
		"competitor-ahead": tl("Concurrent qui passe devant", "Competitor Moving Ahead"),
		"accuracy-error": tl("Nouvelle erreur d’exactitude", "New Accuracy Error"),
		"new-source": tl("Nouvelle source citée", "New Cited Source"),
		anomaly: tl("Anomalie", "Anomaly"),
	};
	return labels[kind];
}

/** A week number, so a lasting situation is told once a week rather than every hour. */
function weekKey(now: Date): string {
	return String(Math.floor(now.getTime() / (WEEK_DAYS * DAY_MS)));
}

function fromItem(item: WatchItem, now: Date, weekly: boolean): Finding {
	const { title, explanation } = describeWatchItem(item);
	return { title, explanation, severity: item.severity, dedupeKey: weekly ? `${item.key}:${weekKey(now)}` : item.key };
}

interface Inputs {
	report: WatchReport;
	errors: Awaited<ReturnType<typeof newErrorsSince>>;
	now: Date;
}

function visibilityDrop(rule: AlertRule, { report, now }: Inputs): Finding[] {
	const brand = report.brand;
	const threshold = rule.threshold ?? DEFAULT_DROP_POINTS;
	if (!brand || brand.recentRuns === 0 || brand.baselineRuns === 0) return [];
	const drop = (brand.baselineRate - brand.recentRate) * PERCENT;
	if (drop < threshold) return [];
	const recent = Math.round(brand.recentRate * PERCENT);
	const before = Math.round(brand.baselineRate * PERCENT);
	return [
		{
			title: tl(`Visibilité en baisse de ${Math.round(drop)} points`, `Visibility down ${Math.round(drop)} points`),
			explanation: tl(
				`Votre marque est citée dans ${recent} % des réponses des 7 derniers jours, contre ${before} % les 4 semaines d’avant (seuil de la règle : ${threshold} points).`,
				`Your brand is named in ${recent}% of answers over the last 7 days, against ${before}% over the 4 weeks before (rule threshold: ${threshold} points).`,
			),
			severity: drop >= HIGH_DROP_FACTOR * threshold ? "high" : "medium",
			dedupeKey: `visibility-drop:${weekKey(now)}`,
		},
	];
}

const FINDERS: Record<AlertRuleKind, (rule: AlertRule, inputs: Inputs) => Finding[]> = {
	"visibility-drop": visibilityDrop,
	"competitor-ahead": (_rule, { report, now }) =>
		report.items.filter((item) => item.kind === "competitor-ahead").map((item) => fromItem(item, now, true)),
	"new-source": (_rule, { report, now }) =>
		report.items.filter((item) => item.kind === "new-domain").map((item) => fromItem(item, now, false)),
	anomaly: (_rule, { report, now }) =>
		report.items.filter((item) => ANOMALY_KINDS.includes(item.kind)).map((item) => fromItem(item, now, true)),
	"accuracy-error": (_rule, { errors }) =>
		errors.map((error) => ({
			title: tl(`Erreur sur « ${error.factLabel} »`, `Error on “${error.factLabel}”`),
			explanation: tl(
				`Une IA affirme « ${error.stated} » alors que la bonne information est « ${error.expected} ».`,
				`An AI states “${error.stated}” while the right information is “${error.expected}”.`,
			),
			severity: error.importance === "high" ? "high" : "medium",
			dedupeKey: `accuracy-error:${error.id}`,
		})),
};

export function findingsFor(rule: AlertRule, inputs: Inputs): Finding[] {
	return FINDERS[rule.kind](rule, inputs);
}

/** Matches the "/" or "//" ending "https://app.example/", nothing inside the URL. */
const TRAILING_SLASHES = /\/+$/;

async function brandLink(brandId: string, appUrl: string): Promise<{ name: string; url: string }> {
	const [row] = await db
		.select({ id: brands.id, name: brands.name, slug: brands.slug, orgSlug: organization.slug })
		.from(brands)
		.innerJoin(organization, eq(organization.id, brands.organizationId))
		.where(eq(brands.id, brandId))
		.limit(1);
	if (!row) throw new Error("Brand not found");
	const base = appUrl.replace(TRAILING_SLASHES, "");
	return {
		name: row.name,
		url: `${base}/app/org/${encodeURIComponent(row.orgSlug)}/brand/${encodeURIComponent(brandSegment(row))}`,
	};
}

function openChannel(channel: AlertChannel) {
	return {
		kind: channel.kind,
		target: openSecret(channel.target, SEALED.alertTarget) ?? "",
		secret: channel.secret ? openSecret(channel.secret, SEALED.alertSecret) : null,
	};
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, ERROR_CHARS);

/** Findings this channel has not had yet; a failed send is tried again. */
async function unsent(rule: AlertRule, channelId: string, findings: Finding[]): Promise<Finding[]> {
	if (findings.length === 0) return [];
	const seen = await db
		.select({ key: alertEvents.dedupeKey, status: alertEvents.status })
		.from(alertEvents)
		.where(
			and(
				eq(alertEvents.ruleId, rule.id),
				eq(alertEvents.channelId, channelId),
				inArray(
					alertEvents.dedupeKey,
					findings.map((finding) => finding.dedupeKey),
				),
			),
		);
	const done = new Set(seen.filter((row) => row.status === "sent").map((row) => row.key));
	return findings.filter((finding) => !done.has(finding.dedupeKey));
}

async function sentRecently(rule: AlertRule, channelId: string, now: Date): Promise<boolean> {
	const since = new Date(now.getTime() - rule.minIntervalHours * HOUR_MS);
	const [row] = await db
		.select({ id: alertEvents.id })
		.from(alertEvents)
		.where(
			and(
				eq(alertEvents.ruleId, rule.id),
				eq(alertEvents.channelId, channelId),
				eq(alertEvents.status, "sent"),
				gte(alertEvents.createdAt, since),
			),
		)
		.limit(1);
	return Boolean(row);
}

async function record(
	brandId: string,
	rule: AlertRule | null,
	channelId: string,
	findings: Finding[],
	status: "sent" | "failed" | "test",
	error: string | null,
	now: Date,
): Promise<void> {
	await Promise.all(
		findings.map((finding) =>
			db
				.insert(alertEvents)
				.values({
					brandId,
					ruleId: rule?.id ?? null,
					channelId,
					dedupeKey: finding.dedupeKey,
					status,
					title: finding.title,
					message: finding.explanation,
					error,
					createdAt: now,
				})
				.onConflictDoUpdate({
					target: [alertEvents.ruleId, alertEvents.channelId, alertEvents.dedupeKey],
					set: { status, error, createdAt: now },
				}),
		),
	);
}

export interface EvaluationResult {
	rules: number;
	sent: number;
	failed: number;
	deduplicated: number;
	throttled: number;
}

const EMPTY_RESULT: EvaluationResult = { rules: 0, sent: 0, failed: 0, deduplicated: 0, throttled: 0 };

function addResults(a: EvaluationResult, b: EvaluationResult): EvaluationResult {
	return {
		rules: a.rules + b.rules,
		sent: a.sent + b.sent,
		failed: a.failed + b.failed,
		deduplicated: a.deduplicated + b.deduplicated,
		throttled: a.throttled + b.throttled,
	};
}

/** One after the other, so two sends to the same channel never race each other's log. */
async function inTurn<T>(items: readonly T[], run: (item: T) => Promise<EvaluationResult>): Promise<EvaluationResult> {
	return items.reduce<Promise<EvaluationResult>>(
		async (previous, item) => addResults(await previous, await run(item)),
		Promise.resolve(EMPTY_RESULT),
	);
}

interface RuleContext {
	brandId: string;
	name: string;
	url: string;
	now: Date;
}

async function sendToChannel(
	rule: AlertRule,
	channel: AlertChannel,
	findings: Finding[],
	context: RuleContext,
	deps: AlertDeps,
): Promise<EvaluationResult> {
	const fresh = await unsent(rule, channel.id, findings);
	const deduplicated = findings.length - fresh.length;
	if (fresh.length === 0) return { ...EMPTY_RESULT, deduplicated };
	if (await sentRecently(rule, channel.id, context.now)) {
		return { ...EMPTY_RESULT, deduplicated, throttled: fresh.length };
	}
	const message: AlertMessage = {
		brandId: context.brandId,
		brandName: context.name,
		ruleLabel: ruleLabel(rule.kind),
		items: fresh,
		url: context.url,
		occurredAt: context.now,
	};
	try {
		await deliverAlert(openChannel(channel), message, deps);
		await record(context.brandId, rule, channel.id, fresh, "sent", null, context.now);
		return { ...EMPTY_RESULT, deduplicated, sent: 1 };
	} catch (error) {
		await record(context.brandId, rule, channel.id, fresh, "failed", errorText(error), context.now);
		return { ...EMPTY_RESULT, deduplicated, failed: 1 };
	}
}

export async function evaluateBrandAlerts(brandId: string, deps: AlertDeps = {}): Promise<EvaluationResult> {
	const now = new Date((deps.now ?? Date.now)());
	const rules = await db
		.select()
		.from(alertRules)
		.where(and(eq(alertRules.brandId, brandId), eq(alertRules.enabled, true)));
	const active = rules.filter((rule) => rule.channelIds.length > 0);
	if (active.length === 0) return EMPTY_RESULT;
	const channels = await db.select().from(alertChannels).where(eq(alertChannels.brandId, brandId));
	const needsErrors = active.some((rule) => rule.kind === "accuracy-error");
	const [report, errors, link] = await Promise.all([
		(deps.report ?? buildWatchReport)(brandId, now),
		needsErrors
			? (deps.accuracyErrors ?? newErrorsSince)(brandId, new Date(now.getTime() - WEEK_DAYS * DAY_MS))
			: Promise.resolve([]),
		brandLink(brandId, deps.appUrl ?? process.env.APP_URL ?? DEFAULT_APP_URL),
	]);
	const context: RuleContext = { brandId, ...link, now };
	return inTurn(active, async (rule) => {
		const findings = findingsFor(rule, { report, errors, now });
		const targets = channels.filter((channel) => channel.enabled && rule.channelIds.includes(channel.id));
		const sent = await inTurn(targets, (channel) => sendToChannel(rule, channel, findings, context, deps));
		return { ...sent, rules: 1 };
	});
}

/** Every brand with an enabled rule, one after the other: each is a few aggregate reads. */
export async function evaluateAllAlerts(deps: AlertDeps = {}): Promise<EvaluationResult> {
	const rows = await db
		.selectDistinct({ brandId: alertRules.brandId })
		.from(alertRules)
		.innerJoin(brands, eq(brands.id, alertRules.brandId))
		.where(and(eq(alertRules.enabled, true), eq(brands.enabled, true)));
	return inTurn(rows, ({ brandId }) =>
		evaluateBrandAlerts(brandId, deps).catch((error) => {
			console.error(`[alerts] brand ${brandId} failed:`, error);
			return { ...EMPTY_RESULT, failed: 1 };
		}),
	);
}

// ── Settings ───────────────────────────────────────────────────────────────

export interface ChannelView {
	id: string;
	kind: AlertChannelKind;
	label: string;
	/** Masked: a webhook URL is itself a secret. */
	target: string;
	hasSecret: boolean;
	enabled: boolean;
}

function viewChannel(channel: AlertChannel): ChannelView {
	const target = openSecret(channel.target, SEALED.alertTarget) ?? "";
	return {
		id: channel.id,
		kind: channel.kind,
		label: channel.label,
		target: channel.kind === "email" ? target : maskSecret(target),
		hasSecret: Boolean(channel.secret),
		enabled: channel.enabled,
	};
}

const RECENT_EVENTS = 50;

export async function alertSettings(brandId: string) {
	const [channels, rules, events] = await Promise.all([
		db.select().from(alertChannels).where(eq(alertChannels.brandId, brandId)).orderBy(alertChannels.createdAt),
		db.select().from(alertRules).where(eq(alertRules.brandId, brandId)).orderBy(alertRules.createdAt),
		db
			.select()
			.from(alertEvents)
			.where(eq(alertEvents.brandId, brandId))
			.orderBy(desc(alertEvents.createdAt))
			.limit(RECENT_EVENTS),
	]);
	return {
		channels: channels.map(viewChannel),
		rules: rules.map((rule) => ({ ...rule, label: ruleLabel(rule.kind) })),
		events: events.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() })),
	};
}

/** Returns the signing secret of a new webhook channel once, so it can be copied to the receiver. */
export async function addChannel(
	brandId: string,
	input: { kind: AlertChannelKind; label: string; target: string },
): Promise<{ id: string; secret: string | null }> {
	const target = validateChannelTarget(input.kind, input.target);
	const secret = input.kind === "webhook" ? randomBytes(SECRET_BYTES).toString("hex") : null;
	const [row] = await db
		.insert(alertChannels)
		.values({
			brandId,
			kind: input.kind,
			label: input.label.trim() || input.kind,
			target: sealSecret(target, SEALED.alertTarget),
			secret: secret ? sealSecret(secret, SEALED.alertSecret) : null,
		})
		.returning({ id: alertChannels.id });
	if (!row) throw new Error("Channel not saved");
	return { id: row.id, secret };
}

export async function deleteChannel(brandId: string, channelId: string): Promise<void> {
	await db.delete(alertChannels).where(and(eq(alertChannels.brandId, brandId), eq(alertChannels.id, channelId)));
}

export async function saveRule(
	brandId: string,
	input: {
		id?: string;
		kind: AlertRuleKind;
		threshold: number | null;
		channelIds: string[];
		minIntervalHours: number;
		enabled: boolean;
	},
): Promise<string> {
	const owned = input.channelIds.length
		? await db
				.select({ id: alertChannels.id })
				.from(alertChannels)
				.where(and(eq(alertChannels.brandId, brandId), inArray(alertChannels.id, input.channelIds)))
		: [];
	const values = {
		kind: input.kind,
		threshold: input.kind === "visibility-drop" ? (input.threshold ?? DEFAULT_DROP_POINTS) : null,
		channelIds: owned.map((row) => row.id),
		minIntervalHours: input.minIntervalHours,
		enabled: input.enabled,
	};
	if (input.id) {
		await db
			.update(alertRules)
			.set(values)
			.where(and(eq(alertRules.brandId, brandId), eq(alertRules.id, input.id)));
		return input.id;
	}
	const [row] = await db
		.insert(alertRules)
		.values({ brandId, ...values })
		.returning({ id: alertRules.id });
	if (!row) throw new Error("Rule not saved");
	return row.id;
}

export async function deleteRule(brandId: string, ruleId: string): Promise<void> {
	await db.delete(alertRules).where(and(eq(alertRules.brandId, brandId), eq(alertRules.id, ruleId)));
}

/** Sends a sample alert through one channel and logs the outcome. */
export async function sendTestAlert(
	brandId: string,
	channelId: string,
	deps: AlertDeps = {},
): Promise<{ ok: boolean; error: string | null }> {
	const [channel] = await db
		.select()
		.from(alertChannels)
		.where(and(eq(alertChannels.brandId, brandId), eq(alertChannels.id, channelId)))
		.limit(1);
	if (!channel) throw new Error("Channel not found");
	const now = new Date((deps.now ?? Date.now)());
	const link = await brandLink(brandId, deps.appUrl ?? process.env.APP_URL ?? DEFAULT_APP_URL);
	const finding: Finding = {
		title: tl("Alerte de test", "Test Alert"),
		explanation: tl(
			"Si vous lisez ce message, ce canal recevra les alertes Mentazia de cette marque.",
			"If you can read this, this channel will receive Mentazia alerts for this brand.",
		),
		severity: "medium",
		dedupeKey: `test:${now.getTime()}:${randomBytes(TEST_KEY_BYTES).toString("hex")}`,
	};
	try {
		await deliverAlert(
			openChannel(channel),
			{
				brandId,
				brandName: link.name,
				ruleLabel: tl("Test", "Test"),
				items: [finding],
				url: link.url,
				occurredAt: now,
				test: true,
			},
			deps,
		);
		await record(brandId, null, channel.id, [finding], "test", null, now);
		return { ok: true, error: null };
	} catch (error) {
		await record(brandId, null, channel.id, [finding], "failed", errorText(error), now);
		return { ok: false, error: errorText(error) };
	}
}
