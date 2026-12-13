import { FixedWindowLimiter } from "@workspace/lib/agency";
import { describe, expect, it } from "vitest";
import { HOSTED_PER_MINUTE, hostedResponse } from "./hosted-route";

const HTTP_OK = 200;
const HTTP_TOO_MANY = 429;
const KEY_BUDGET = 4;

function visit(address: string): Request {
	return new Request("https://app.example/api/hosted/t/llms.txt", { headers: { "x-forwarded-for": address } });
}

const serve = async () => ({ contentType: "text/plain; charset=utf-8", body: "# Acme" });

describe("hosted files route", () => {
	it("limits each visitor, in a limiter that forgets old visitors", async () => {
		const limiter = new FixedWindowLimiter(HOSTED_PER_MINUTE, 60_000, KEY_BUDGET);
		const deps = { serve, limiter };
		for (let index = 0; index < HOSTED_PER_MINUTE; index++) {
			expect((await hostedResponse(visit("198.51.100.1"), "t", "llms.txt", deps)).status).toBe(HTTP_OK);
		}
		const refused = await hostedResponse(visit("198.51.100.1"), "t", "llms.txt", deps);
		expect(refused.status).toBe(HTTP_TOO_MANY);
		expect(refused.headers.get("retry-after")).toBe("60");
		for (let index = 0; index < KEY_BUDGET * 2; index++) {
			expect((await hostedResponse(visit(`203.0.113.${index}`), "t", "llms.txt", deps)).status).toBe(HTTP_OK);
		}
		const served = await hostedResponse(visit("192.0.2.1"), "t", "llms.txt", deps);
		expect(served.headers.get("content-security-policy")).toContain("sandbox");
		expect(await served.text()).toBe("# Acme");
	});
});
