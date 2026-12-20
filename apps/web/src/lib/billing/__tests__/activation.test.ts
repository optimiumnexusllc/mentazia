import { describe, expect, it } from "vitest";
import { ACTIVATION_ATTEMPTS, waitForActivation } from "../activation";

const noSleep = async () => undefined;

describe("waitForActivation", () => {
	it("enters as soon as the server confirms the plan", async () => {
		const answers = [false, false, true];
		let calls = 0;
		const outcome = await waitForActivation({ isActive: async () => answers[calls++] ?? false, sleep: noSleep });
		expect(outcome).toBe("active");
		expect(calls).toBe(3);
	});

	it("gives up after the last attempt instead of waiting forever", async () => {
		let calls = 0;
		const outcome = await waitForActivation({
			isActive: async () => {
				calls += 1;
				return false;
			},
			sleep: noSleep,
		});
		expect(outcome).toBe("timeout");
		expect(calls).toBe(ACTIVATION_ATTEMPTS);
	});

	it("reports a failed request rather than spinning", async () => {
		const outcome = await waitForActivation({
			isActive: async () => {
				throw new Error("network");
			},
			sleep: noSleep,
		});
		expect(outcome).toBe("failed");
	});
});
