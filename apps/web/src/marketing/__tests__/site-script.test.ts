import { runInNewContext } from "node:vm";
import { currencyHints } from "@workspace/config/currency";
import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import SITE_SCRIPT from "../site-script.js?raw";

interface Visit {
	cookie?: string;
	timeZone?: string;
	languages?: string[];
}

const HINTS = JSON.stringify(currencyHints()).replaceAll('"', "&quot;");

/** A page with the site script run in it, as a browser would at the end of the body. */
function visit(body: string, { cookie = "", timeZone = "UTC", languages = ["en-US"] }: Visit = {}) {
	const { document, window } = parseHTML(`<!DOCTYPE html><html><body>${body}</body></html>`);
	let jar = cookie;
	Object.defineProperty(document, "cookie", {
		get: () => jar,
		set: (value: string) => {
			jar = [jar, value.split(";")[0]].filter(Boolean).join("; ");
		},
	});
	const intl = { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone }) }) };
	runInNewContext(SITE_SCRIPT, {
		document,
		navigator: { languages, language: languages[0] },
		Intl: intl,
		setTimeout,
	});
	const fire = (target: Element, type: string, init: Record<string, unknown> = {}) => {
		const event = new window.Event(type, { bubbles: true, cancelable: true });
		Object.assign(event, init);
		target.dispatchEvent(event);
		return event;
	};
	return { document, window, fire, cookies: () => jar };
}

const PRICES = `<p><span data-price="usd" hidden>$29</span><span data-price="eur">29 €</span><span data-price="xof" hidden>15 000 FCFA</span><span data-price="xaf" hidden>15 000 FCFA</span></p>
<button type="button" data-currency-pick="usd" aria-pressed="false">USD</button>
<button type="button" data-currency-pick="xof" aria-pressed="false">FCFA</button>
<span hidden data-currency-hints="${HINTS}"></span>`;

const shown = (document: Document) =>
	Array.from(document.querySelectorAll("[data-price]"))
		.filter((price) => !price.hasAttribute("hidden"))
		.map((price) => price.getAttribute("data-price"));

describe("the site script", () => {
	it("closes the mobile menu with Escape and gives focus back to its toggle", () => {
		const { document, fire } = visit(
			'<details data-menu open><summary>Menu</summary><nav><a id="link" href="/tarifs">Tarifs</a></nav></details>',
		);
		const summary = document.querySelector("summary") as HTMLElement;
		let focused = false;
		summary.focus = () => {
			focused = true;
		};
		fire(document.getElementById("link") as Element, "keydown", { key: "Escape" });
		expect(document.querySelector("details")?.hasAttribute("open")).toBe(false);
		expect(focused).toBe(true);
	});

	it("shows prices in the visitor's chosen currency, else the one of their time zone, else their region's", () => {
		expect(shown(visit(PRICES, { cookie: "mentazia_currency=usd" }).document)).toEqual(["usd"]);
		expect(shown(visit(PRICES, { timeZone: "Africa/Abidjan" }).document)).toEqual(["xof"]);
		expect(shown(visit(PRICES, { timeZone: "Africa/Douala" }).document)).toEqual(["xaf"]);
		expect(shown(visit(PRICES, { timeZone: "Europe/Berlin" }).document)).toEqual(["eur"]);
		expect(shown(visit(PRICES, { timeZone: "Europe/London", languages: ["fr-SN"] }).document)).toEqual(["xof"]);
		expect(shown(visit(PRICES, { timeZone: "UTC", languages: ["fr"] }).document)).toEqual(["eur"]);
	});

	it("switches currency on a picker button and remembers it", () => {
		const { document, fire, cookies } = visit(PRICES);
		fire(document.querySelector('[data-currency-pick="xof"]') as Element, "click");
		expect(shown(document)).toEqual(["xof"]);
		expect(document.querySelector('[data-currency-pick="xof"]')?.getAttribute("aria-pressed")).toBe("true");
		expect(document.querySelector('[data-currency-pick="usd"]')?.getAttribute("aria-pressed")).toBe("false");
		expect(cookies()).toContain("mentazia_currency=xof");
	});

	it("filters articles by topic and says how many are shown", () => {
		const { document, fire } = visit(`<div data-filter-root>
<button data-filter-pick="*" aria-pressed="true">Tous</button><button data-filter-pick="tech" aria-pressed="false">Tech</button>
<p data-filter-count data-one="{n} article" data-many="{n} articles">3 articles</p>
<article data-filter-item="tech">A</article><article data-filter-item="geo">B</article><article data-filter-item="geo">C</article></div>`);
		fire(document.querySelector('[data-filter-pick="tech"]') as Element, "click");
		const visible = Array.from(document.querySelectorAll("article")).filter((item) => !item.hasAttribute("hidden"));
		expect(visible.map((item) => item.textContent)).toEqual(["A"]);
		expect(document.querySelector("[data-filter-count]")?.textContent).toBe("1 article");
		fire(document.querySelector('[data-filter-pick="*"]') as Element, "click");
		expect(document.querySelector("[data-filter-count]")?.textContent).toBe("3 articles");
	});

	it("recomputes the margin of error as the sliders move, as the page does on the server", () => {
		const { document, fire } = visit(`<div data-calc="wilson" data-percent-suffix=" %">
<p data-calc-text="{mentioned} réponses sur {answers} citent la marque">12 réponses sur 40 citent la marque</p>
<p data-calc-text="entre {low} et {high}"></p>
<input type="range" data-calc-input="answers" value="40"><input type="range" data-calc-input="rate" value="30">
<td data-calc-row="1200"></td></div>`);
		const answers = document.querySelector('[data-calc-input="answers"]') as HTMLInputElement;
		answers.setAttribute("value", "400");
		answers.value = "400";
		fire(answers, "input");
		const texts = Array.from(document.querySelectorAll("[data-calc-text]")).map((node) => node.textContent);
		expect(texts).toEqual(["120 réponses sur 400 citent la marque", "entre 26 % et 35 %"]);
		expect(document.querySelector("[data-calc-row]")?.textContent).toBe("27 % – 33 %");
	});

	it("marks a posting form as busy and sends it once", () => {
		const { document, fire } =
			visit(`<form data-pending method="post"><button data-pending-label="Analyse…">Lancer</button>
<p role="status" data-pending-status="Audit en cours"></p></form>`);
		const form = document.querySelector("form") as Element;
		expect(fire(form, "submit").defaultPrevented).toBe(false);
		expect(form.getAttribute("aria-busy")).toBe("true");
		expect(document.querySelector("button")?.textContent).toBe("Analyse…");
		expect(document.querySelector('[role="status"]')?.textContent).toBe("Audit en cours");
		expect(fire(form, "submit").defaultPrevented).toBe(true);
	});

	it("makes a busy form usable again when the visitor comes back to it with the Back button", () => {
		const { document, window, fire } =
			visit(`<form data-pending method="post"><button data-pending-label="Analyse…"><svg></svg>Lancer</button>
<p role="status" data-pending-status="Audit en cours"></p></form>`);
		const form = document.querySelector("form") as Element;
		const idle = document.querySelector("button")?.innerHTML;
		fire(form, "submit");
		fire(window as unknown as Element, "pageshow", { persisted: false });
		expect(form.getAttribute("aria-busy")).toBe("true");
		fire(window as unknown as Element, "pageshow", { persisted: true });
		expect(form.hasAttribute("aria-busy")).toBe(false);
		expect(document.querySelector("button")?.innerHTML).toBe(idle);
		expect(document.querySelector('[role="status"]')?.textContent).toBe("");
		expect(fire(form, "submit").defaultPrevented).toBe(false);
	});

	it("ticks the offer a card links to in the quote form", () => {
		const { document, fire } = visit(`<a href="#devis" data-offer-pick="scale">Scale</a>
<form><input type="radio" name="offer" value="growth" checked><input type="radio" name="offer" value="scale"></form>`);
		fire(document.querySelector("[data-offer-pick]") as Element, "click");
		expect((document.querySelector('input[value="scale"]') as HTMLInputElement).checked).toBe(true);
	});
});
