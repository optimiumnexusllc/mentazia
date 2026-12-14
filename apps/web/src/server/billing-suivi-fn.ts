import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import {
	BILLING_BACKFILL_QUEUE,
	type BillingBackfillData,
	customerInvoices,
	type InvoiceView,
} from "@workspace/deployment/billing/tracking";
import { abandonBackfillRun, startBackfillRun } from "@workspace/lib/billing/backfill";
import { safeError } from "@workspace/lib/billing/events";
import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { AuthenticationRequiredError } from "@/lib/auth/session-errors";
import { getBoss } from "@/lib/boss-client";
import {
	assertBillingAdmin,
	backfill,
	type CustomerView,
	customerView,
	exportCsv,
	journal,
	type SuiviView,
	suiviView,
} from "./billing-suivi";

export type SuiviData = SuiviView;

/** Read past the cookie cache, as Paiements › Configuration does, so a revoked admin role counts at once. */
async function requireAuthSession() {
	const session = await auth.api.getSession({ headers: getRequestHeaders(), query: { disableCookieCache: true } });
	if (!session) throw new AuthenticationRequiredError();
	return session;
}

/** Records the run, then queues it for the worker; a run that cannot be queued is closed with the reason. */
async function startBackfill(requestedBy: string): Promise<string> {
	const runId = await startBackfillRun(requestedBy);
	try {
		const boss = await getBoss();
		const data: BillingBackfillData = { runId, requestedBy };
		await boss.send(BILLING_BACKFILL_QUEUE, data);
		return runId;
	} catch (error) {
		await abandonBackfillRun(runId, error);
		throw error;
	}
}

const MAX_TYPE_LENGTH = 60;
const MAX_ID_LENGTH = 100;

export const getBillingSuiviFn = createServerFn({ method: "GET" }).handler(async () =>
	suiviView(await requireAuthSession()),
);

export const getBillingJournalFn = createServerFn({ method: "GET" })
	.validator(
		z.object({
			type: z.string().max(MAX_TYPE_LENGTH).optional(),
			status: z.enum(["processed", "failed", "ignored"]).optional(),
			before: z.string().datetime().optional(),
		}),
	)
	.handler(async ({ data }) => journal(await requireAuthSession(), data));

export interface CustomerPage extends CustomerView {
	invoices: InvoiceView[] | null;
	invoicesError: string | null;
}

export const getBillingCustomerFn = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId: z.string().min(1).max(MAX_ID_LENGTH) }))
	.handler(async ({ data }): Promise<CustomerPage> => {
		const view = await customerView(await requireAuthSession(), data.organizationId);
		if (!view.stripeCustomerId) return { ...view, invoices: null, invoicesError: null };
		try {
			return { ...view, invoices: await customerInvoices(view.stripeCustomerId), invoicesError: null };
		} catch (error) {
			return { ...view, invoices: null, invoicesError: safeError(error) };
		}
	});

export const runBillingBackfillFn = createServerFn({ method: "POST" })
	.validator(z.object({ confirm: z.literal(true) }))
	.handler(async () => backfill(await requireAuthSession(), startBackfill));

const MAX_EXPORT_DAYS = 400;
const DAY_MS = 86_400_000;

export const exportBillingCsvFn = createServerFn({ method: "POST" })
	.validator(
		z
			.object({
				kind: z.enum(["events", "subscriptions"]),
				from: z.string().date(),
				to: z.string().date(),
			})
			.refine(
				(value) => {
					const span = Date.parse(value.to) - Date.parse(value.from);
					return span >= 0 && span <= MAX_EXPORT_DAYS * DAY_MS;
				},
				{ message: "Invalid period" },
			),
	)
	.handler(async ({ data }) => {
		const session = await requireAuthSession();
		assertBillingAdmin(session);
		const to = new Date(Date.parse(`${data.to}T00:00:00Z`) + DAY_MS);
		return exportCsv(session, data.kind, { from: new Date(`${data.from}T00:00:00Z`), to });
	});
