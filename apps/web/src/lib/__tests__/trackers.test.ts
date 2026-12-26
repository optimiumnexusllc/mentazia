import { ACCEPT_ALL, saveConsent } from "@workspace/ui/lib/cookie-consent";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const posthogInit = vi.fn();
vi.mock("posthog-js", () => ({
	default: {
		init: posthogInit,
		has_opted_out_capturing: () => false,
		register: () => {},
		reset: () => {},
		opt_out_capturing: () => {},
	},
}));

interface ScriptStub {
	src: string;
	async: boolean;
}

let appendedScripts: ScriptStub[];

// The unit project runs in Node: a window that carries events and storage, and a head that records scripts.
function installBrowserGlobals(timeZone: string): void {
	appendedScripts = [];
	const stored = new Map<string, string>();
	const localStorage = {
		getItem: (key: string) => stored.get(key) ?? null,
		setItem: (key: string, value: string) => stored.set(key, value),
		removeItem: (key: string) => stored.delete(key),
	};
	vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage, location: { hostname: "mentazia.com" } }));
	vi.stubGlobal("document", {
		cookie: "",
		createElement: () => ({ src: "", async: false }) as ScriptStub,
		head: { appendChild: (node: ScriptStub) => appendedScripts.push(node) },
	});
	vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
		timeZone,
	} as Intl.ResolvedDateTimeFormatOptions);
}

async function startEverything() {
	vi.resetModules();
	const { startTrackers } = await import("../trackers");
	return startTrackers({
		mode: "cloud",
		posthogKey: "phc_test",
		posthogHost: "https://eu.i.posthog.com",
		clarityProjectId: "clarity-test",
		crispWebsiteId: "crisp-test",
	});
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => posthogInit.mockClear());
afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("third-party tools on our own deployments", () => {
	it.each(["Africa/Abidjan", "America/Toronto", "Europe/Paris"])(
		"load nothing before the visitor consents, even in %s",
		async (zone) => {
			installBrowserGlobals(zone);
			await startEverything();
			await flush();

			expect(appendedScripts).toEqual([]);
			expect(posthogInit).not.toHaveBeenCalled();
		},
	);

	it("start once the visitor accepts", async () => {
		installBrowserGlobals("Africa/Abidjan");
		await startEverything();

		saveConsent(ACCEPT_ALL);
		await flush();

		expect(appendedScripts.map((script) => script.src)).toEqual(["https://www.clarity.ms/tag/clarity-test"]);
		expect(posthogInit).toHaveBeenCalledOnce();
	});
});
