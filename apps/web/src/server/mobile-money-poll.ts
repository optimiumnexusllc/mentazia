/** When the payment return page asks the provider again rather than showing what is stored. Pure, for tests. */

interface PolledPayment {
	status: string;
	createdAt: Date;
	lastCheckedAt: Date | null;
}

const RECHECK_MS = 10_000;
const HOUR_MS = 3_600_000;
const CHECK_HOURS = 48;
const RETRY_HOURS = 2;
/** A pending payment is asked about for as long as the worker would. */
const PENDING_POLL_MS = CHECK_HOURS * HOUR_MS;
/**
 * A failed attempt is asked about while the customer can still be on the
 * provider's page (Flutterwave keeps it an hour) and try again there.
 */
const FAILED_POLL_MS = RETRY_HOURS * HOUR_MS;

/** Whether the return page should ask the provider again now, rather than show what is stored. */
export function shouldAskProvider(payment: PolledPayment, now = Date.now()): boolean {
	const age = now - payment.createdAt.getTime();
	const open =
		payment.status === "pending" ? age < PENDING_POLL_MS : payment.status === "failed" && age < FAILED_POLL_MS;
	return open && (!payment.lastCheckedAt || now - payment.lastCheckedAt.getTime() >= RECHECK_MS);
}
