/** The Stripe webhook usually lands within seconds; past this the page stops claiming anything. */
export const ACTIVATION_ATTEMPTS = 30;
export const ACTIVATION_INTERVAL_MS = 2000;

export type ActivationOutcome = "active" | "timeout" | "failed";

export interface ActivationDeps {
	/** True once the server says the organization holds a plan. */
	isActive: () => Promise<boolean>;
	sleep?: (ms: number) => Promise<void>;
	cancelled?: () => boolean;
	attempts?: number;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Polls the server, never the success URL; a request that fails ends in "failed" rather than a spinner forever. */
export async function waitForActivation(deps: ActivationDeps): Promise<ActivationOutcome> {
	const sleep = deps.sleep ?? wait;
	const attempts = deps.attempts ?? ACTIVATION_ATTEMPTS;
	const poll = async (attempt: number): Promise<ActivationOutcome> => {
		if (attempt >= attempts || deps.cancelled?.()) return "timeout";
		try {
			if (await deps.isActive()) return "active";
		} catch {
			return "failed";
		}
		await sleep(ACTIVATION_INTERVAL_MS);
		return poll(attempt + 1);
	};
	return poll(0);
}
