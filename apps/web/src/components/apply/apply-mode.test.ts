import { describe, expect, it } from "vitest";
import { effectiveMode, withChannel } from "./apply-mode";

describe("draft or publish in the apply dialog", () => {
	it("never asks GitHub to publish: a pull request is reviewed first", () => {
		expect(effectiveMode({ channel: "github", contentChange: true }, "publish")).toBe("draft");
		expect(effectiveMode({ channel: "shopify", contentChange: true }, "publish")).toBe("publish");
		expect(effectiveMode({ channel: "edge", contentChange: true }, "draft")).toBe("publish");
	});

	it("drops the publishing consent and goes back to draft when the channel changes", () => {
		expect(withChannel("webflow")).toEqual({ channel: "webflow", mode: "draft", confirmed: false });
	});
});
