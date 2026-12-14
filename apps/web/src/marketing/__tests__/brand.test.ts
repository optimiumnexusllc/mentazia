import { planPrice } from "@workspace/config/currency";
import { runWithLocale } from "@workspace/i18n/server";
import { describe, expect, it } from "vitest";
import { decideHost, hostsFromEnv } from "@/lib/site-routing";
import { brandFactsJson, brandSettingsFromEnv, officialFacts, planLines } from "../brand/facts";
import {
	GOOGLE_AI_FEATURES_URL,
	mentaziaLlmsFullTxt,
	mentaziaLlmsTxt,
	uncuratedPages,
	withoutTitle,
} from "../brand/llms";
import {
	markdownLocation,
	markdownRequestOf,
	markdownResponse,
	prefersMarkdown,
	renderMarkdown,
	routingUrl,
	withMarkdownAlternate,
} from "../brand/markdown";
import { pressHead } from "../brand/press-head";
import { siteSitemap } from "../feeds";
import { TtlCache } from "../lru";
import { isMarketingPath, PAGES } from "../paths";

const SETTINGS = brandSettingsFromEnv({});
const get = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });

const PAGE_HTML = `<!DOCTYPE html><html lang="fr"><head><title>À propos · Mentazia</title>
<meta name="description" content="Qui édite Mentazia."></head><body>
<header><nav><a href="/tarifs">Tarifs</a></nav></header>
<main>
<nav aria-label="Fil d’Ariane"><ol><li><a href="/">Accueil</a></li><li><span aria-hidden="true">/</span><span>À propos</span></li></ol></nav>
<h1>À propos de Mentazia</h1>
<p>Mentazia aide les marques à être <strong>recommandées</strong> par les IA.</p>
<h2>Offres</h2>
<ul><li>Starter : 29 $ par mois</li><li>Pro : 299 $ par mois</li></ul>
<p><a href="/test-ia">Essayer le test IA gratuit</a></p>
<form><input name="email"><button>Envoyer</button></form>
</main>
<footer>© Optimium Nexus, LLC</footer></body></html>`;

const MAIN_TEXTS = [
	"À propos de Mentazia",
	"Mentazia aide les marques à être",
	"recommandées",
	"par les IA.",
	"Offres",
	"Starter : 29 $ par mois",
	"Pro : 299 $ par mois",
	"Essayer le test IA gratuit",
];

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;

// One llms.txt file-list entry: "- [Title](https://x.y/p.md): note"; rejects "- Title", "- [T](/relative)".
// https://regex101.com/?flavor=javascript&regex=%5E-%20%5C%5B%5B%5E%5C%5D%5D%2B%5C%5D%5C(https%3A%5C%2F%5C%2F%5B%5E)%5Cs%5D%2B%5C)(%3A%20.%2B)%3F%24&flags=gm&testString=-%20%5BTitle%5D(https%3A%2F%2Fx.y%2Fp.md)%3A%20note%0A-%20Title%0A-%20%5BT%5D(%2Frelative)
const FILE_LIST_ENTRY = /^- \[[^\]]+\]\(https:\/\/[^)\s]+\)(: .+)?$/;
// An H1 or H2 heading: "# A", "## B"; rejects "### C".
// https://regex101.com/?flavor=javascript&regex=%5E%23%7B1%2C2%7D%20&flags=gm&testString=%23%20A%0A%23%23%20B%0A%23%23%23%20C
const H1_OR_H2 = /^#{1,2} /;
// An H1 heading at a line start: "# A"; rejects "## B".
// https://regex101.com/?flavor=javascript&regex=%5E%23%20&flags=gm&testString=%23%20A%0A%23%23%20B
const H1_LINE = /^# /gm;
// A blockquote line: "> summary"; rejects ">", "text".
// https://regex101.com/?flavor=javascript&regex=%5E%3E%20.%2B&flags=gm&testString=%3E%20summary%0A%3E%0Atext
const BLOCKQUOTE = /^> .+/;
// The word "debated": "is debated"; rejects "debate".
// https://regex101.com/?flavor=javascript&regex=debated&flags=g&testString=is%20debated%0Adebate
const DEBATED = /debated/;
// What must never be published: the registered agent's street, an EIN ("12-3456789"), a phone number, address or phone fields. Rejects "2026-12-14".
// https://regex101.com/?flavor=javascript&regex=Little%20Falls%7CWilmington%7C%5Cb%5Cd%7B2%7D-%5Cd%7B7%7D%5Cb%7C%5C%2B%5Cd%5B%5Cd%5Cs%5D%7B7%2C%7D%7C%22telephone%22%7C%22address%22&flags=i&testString=12-3456789%0A%2B225%2007%2000%2000%2000%0A2026-12-14
const PRIVATE_DETAILS = /Little Falls|Wilmington|\b\d{2}-\d{7}\b|\+\d[\d\s]{7,}|"telephone"|"address"/i;
// Whitespace of any kind, to compare formatted numbers: "15 000" (narrow space) → "15 000".
// https://regex101.com/?flavor=javascript&regex=%5Cs&flags=g&testString=15%E2%80%AF000
const ANY_SPACE = /\s/g;

const htmlPage =
	(status = HTTP_OK) =>
	async () =>
		new Response(PAGE_HTML, { status, headers: { "content-type": "text/html; charset=utf-8" } });
const CACHE_MS = 60_000;
const fresh = () => ({ cache: new TtlCache<string | null>({ max: 10, ttlMs: CACHE_MS }) });

describe("Markdown versions of public pages", () => {
	it("are asked at /<page>.md, /index.md, or with Accept: text/markdown", () => {
		expect(markdownRequestOf(get("https://www.mentazia.com/a-propos.md"))).toEqual({ page: "/a-propos", suffix: true });
		expect(markdownRequestOf(get("https://www.mentazia.com/index.md"))).toEqual({ page: "/", suffix: true });
		expect(markdownRequestOf(get("https://www.mentazia.com/en.md"))).toEqual({ page: "/en", suffix: true });
		expect(markdownRequestOf(get("https://www.mentazia.com/presse.md"))).toEqual({ page: "/presse", suffix: true });
		expect(
			markdownRequestOf(get("https://www.mentazia.com/en/pricing/", { accept: "text/markdown, text/html;q=0.5" })),
		).toEqual({ page: "/en/pricing", suffix: false });
	});

	it("are never served to browsers, private pages or writes", () => {
		const browser = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
		expect(markdownRequestOf(get("https://www.mentazia.com/tarifs", { accept: browser }))).toBeNull();
		expect(markdownRequestOf(get("https://www.mentazia.com/app.md"))).toBeNull();
		expect(markdownRequestOf(get("https://www.mentazia.com/app", { accept: "text/markdown" }))).toBeNull();
		expect(markdownRequestOf(new Request("https://www.mentazia.com/tarifs.md", { method: "POST" }))).toBeNull();
		expect(prefersMarkdown("text/markdown;q=0")).toBe(false);
		expect(prefersMarkdown("text/html, text/markdown;q=0.9")).toBe(false);
		expect(prefersMarkdown("text/markdown")).toBe(true);
	});

	it("say exactly what the page's main content says, and nothing of its header, footer or forms", async () => {
		const response = await renderMarkdown(
			get("https://www.mentazia.com/a-propos.md"),
			"/a-propos",
			htmlPage(),
			fresh(),
		);
		expect(response).not.toBeNull();
		const body = (await response?.text()) ?? "";
		const [, header = "", markdown = ""] = body.split("---\n");
		MAIN_TEXTS.forEach((text) => {
			expect(markdown).toContain(text);
		});
		expect(markdown).toContain("# À propos de Mentazia");
		expect(markdown).toContain("- Starter : 29 $ par mois");
		expect(markdown).toContain("[Essayer le test IA gratuit](https://www.mentazia.com/test-ia)");
		["Tarifs", "Optimium Nexus", "Envoyer", "Accueil /"].forEach((absent) => {
			expect(markdown).not.toContain(absent);
		});
		expect(header).toContain('url: "https://www.mentazia.com/a-propos"');
		expect(header).toContain("lang: fr");
	});

	it("are served as text/markdown at the .md address, cacheable by anyone, with the page as canonical", async () => {
		const response = await renderMarkdown(
			get("https://www.mentazia.com/en/about.md"),
			"/en/about",
			htmlPage(),
			fresh(),
		);
		expect(response?.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
		expect(response?.headers.get("cache-control")).toBe("public, max-age=3600");
		expect(response?.headers.get("link")).toContain('<https://www.mentazia.com/en/about>; rel="canonical"');
		expect(response?.headers.get("content-language")).toBe("en");
		const head = await renderMarkdown(
			new Request("https://www.mentazia.com/en/about.md", { method: "HEAD" }),
			"/en/about",
			htmlPage(),
			fresh(),
		);
		expect(await head?.text()).toBe("");
	});

	it("negotiated at the page's own address, are kept out of shared caches and name their own address", async () => {
		const request = get("https://www.mentazia.com/en/about", { accept: "text/markdown" });
		const response = await renderMarkdown(request, "/en/about", htmlPage(), { ...fresh(), suffix: false });
		expect(response?.headers.get("cache-control")).toMatch(/^private\b/);
		expect(response?.headers.get("vary")).toBe("Accept");
		expect(response?.headers.get("content-location")).toBe("https://www.mentazia.com/en/about.md");
	});

	it("are not invented for a page that does not render", async () => {
		expect(
			await renderMarkdown(get("https://www.mentazia.com/x.md"), "/en/nope", htmlPage(HTTP_NOT_FOUND), fresh()),
		).toBeNull();
		const noMain = async () =>
			new Response("<html><body><p>Hi</p></body></html>", { headers: { "content-type": "text/html" } });
		expect(await renderMarkdown(get("https://www.mentazia.com/tarifs.md"), "/tarifs", noMain, fresh())).toBeNull();
	});

	it("render each page once for a burst of requests, and answer a .md of no page with a plain 404", async () => {
		let renders = 0;
		const counted = async () => {
			renders++;
			return htmlPage()();
		};
		const options = fresh();
		const request = get("https://www.mentazia.com/a-propos.md");
		await Promise.all([1, 2, 3].map(() => renderMarkdown(request, "/a-propos", counted, options)));
		await renderMarkdown(request, "/a-propos", counted, options);
		expect(renders).toBe(1);

		let missing = 0;
		const gone = async () => {
			missing++;
			return htmlPage(HTTP_NOT_FOUND)();
		};
		const response = await markdownResponse(
			get("https://www.mentazia.com/en/nope.md"),
			{ page: "/en/nope", suffix: true },
			gone,
			fresh(),
		);
		expect(response?.status).toBe(HTTP_NOT_FOUND);
		expect(response?.headers.get("content-type")).toContain("text/plain");
		expect(missing).toBe(1);
	});

	it("of a case study are read fresh and never kept, so a withdrawn study disappears at once", async () => {
		let renders = 0;
		const counted = async () => {
			renders++;
			return htmlPage()();
		};
		const options = fresh();
		const request = get("https://www.mentazia.com/etudes-de-cas/acme-banque.md");
		const first = await renderMarkdown(request, "/etudes-de-cas/acme-banque", counted, options);
		await renderMarkdown(request, "/etudes-de-cas/acme-banque", counted, options);
		expect(renders).toBe(2);
		expect(first?.headers.get("cache-control")).toBe("no-store");
	});

	it("exist only for real pages: unknown pages under a section are not rendered", () => {
		expect(markdownRequestOf(get("https://www.mentazia.com/secteurs/nope.md"))).toBeNull();
		expect(markdownRequestOf(get("https://www.mentazia.com/en/anything.md"))).toBeNull();
		expect(markdownRequestOf(get("https://www.mentazia.com/secteurs/banques.md"))).toEqual({
			page: "/secteurs/banques",
			suffix: true,
		});
	});

	it("of a page written in capitals are sent to the one address, as the page is", () => {
		const hosts = hostsFromEnv({ PUBLIC_SITE_URL: "https://www.mentazia.com", APP_URL: "https://app.mentazia.com" });
		const request = get("https://www.mentazia.com/TARIFS.md");
		const markdown = markdownRequestOf(request);
		expect(markdown).toEqual({ page: "/TARIFS", suffix: true });
		const decision = decideHost(routingUrl(request, markdown), hosts);
		expect(markdownLocation(decision.redirect?.location ?? "")).toBe("https://www.mentazia.com/tarifs.md");
	});

	it("are announced by every public HTML page, which also varies on Accept", () => {
		const html = () => new Response("<html></html>", { headers: { "content-type": "text/html", vary: "Cookie" } });
		const page = withMarkdownAlternate(get("https://www.mentazia.com/tarifs"), html());
		expect(page.headers.get("vary")).toBe("Cookie, Accept");
		expect(page.headers.get("link")).toBe(
			'<https://www.mentazia.com/tarifs.md>; rel="alternate"; type="text/markdown"',
		);
		expect(withMarkdownAlternate(get("https://www.mentazia.com/app"), html()).headers.get("link")).toBeNull();
		const missing = new Response("<html></html>", { status: HTTP_NOT_FOUND, headers: { "content-type": "text/html" } });
		const notFound = withMarkdownAlternate(get("https://www.mentazia.com/tarifs"), missing);
		expect(notFound.headers.get("link")).toBeNull();
		expect(notFound.headers.get("vary")).toBeNull();
		const head = runWithLocale("fr", () => pressHead());
		expect(head.links).toContainEqual({
			rel: "alternate",
			type: "text/markdown",
			href: "https://www.mentazia.com/presse.md",
		});
	});

	it("live on the same host as their page", () => {
		const hosts = hostsFromEnv({ PUBLIC_SITE_URL: "https://www.mentazia.com", APP_URL: "https://app.mentazia.com" });
		const onSite = get("https://www.mentazia.com/a-propos.md");
		expect(decideHost(routingUrl(onSite, markdownRequestOf(onSite)), hosts)).toEqual({ onSite: true });
		const onApp = get("https://app.mentazia.com/a-propos.md?x=1");
		const decision = decideHost(routingUrl(onApp, markdownRequestOf(onApp)), hosts);
		expect(markdownLocation(decision.redirect?.location ?? "")).toBe("https://www.mentazia.com/a-propos.md?x=1");
		expect(decideHost(new URL("https://www.mentazia.com/brand-facts.json"), hosts)).toEqual({ onSite: true });
	});
});

describe("llms-full.txt", () => {
	it("keeps the site's text whole when it has no section heading", () => {
		expect(withoutTitle("Mentazia mesure la visibilité")).toBe("Mentazia mesure la visibilité");
		expect(withoutTitle("# Site\nintro\n## Offres\ntexte")).toBe("## Offres\ntexte");
	});
});

describe("llms.txt", () => {
	const llms = mentaziaLlmsTxt(SETTINGS);
	const lines = llms.split("\n");

	it("follows llmstxt.org: H1, summary, details without H1/H2, then H2 link lists", () => {
		expect(lines[0]).toBe("# Mentazia");
		expect(lines[2]).toMatch(BLOCKQUOTE);
		const firstH2 = lines.findIndex((line) => line.startsWith("## "));
		expect(lines.slice(1, firstH2).some((line) => H1_OR_H2.test(line))).toBe(false);
		expect(lines.filter((line) => line.startsWith("# "))).toHaveLength(1);
		lines
			.slice(firstH2)
			.filter((line) => line && !line.startsWith("## "))
			.forEach((line) => {
				expect(line).toMatch(FILE_LIST_ENTRY);
			});
	});

	it("links every public page, in both languages, to its Markdown version", () => {
		Object.values(PAGES)
			.flatMap((page) => [page.fr, page.en])
			.map((path) => (path === "/" ? "/index.md" : `${path}.md`))
			.forEach((md) => {
				expect(llms).toContain(`(https://www.mentazia.com${md})`);
			});
		expect(uncuratedPages()).toEqual([]);
	});

	it("states the official facts and says honestly that its use is debated", () => {
		expect(llms).toContain("Optimium Nexus, LLC");
		expect(llms).toContain("$29");
		expect(llms).toContain("FCFA");
		expect(llms).toContain(GOOGLE_AI_FEATURES_URL);
		expect(llms).toMatch(DEBATED);
		const full = mentaziaLlmsFullTxt(SETTINGS);
		expect(full.startsWith("# Mentazia: full text\n\n> ")).toBe(true);
		expect(full).toContain("## English");
		expect(full).toContain("## Français");
		expect(full.match(H1_LINE)).toHaveLength(1);
	});
});

describe("official facts and press page", () => {
	it("take prices from the billing catalog", () => {
		const starter = planLines("fr").find((line) => line.startsWith("Starter"));
		expect(starter?.replace(ANY_SPACE, " ")).toContain(
			planPrice("starter", "xof").monthly.toLocaleString("fr-FR").replace(ANY_SPACE, " "),
		);
		expect(planLines("en").find((line) => line.startsWith("Agency"))).toContain(
			`$${planPrice("agency", "usd").monthly}`,
		);
	});

	it("show the owner's launch date, press contact and profiles only when they are valid", () => {
		expect(officialFacts(SETTINGS).some((fact) => fact.id === "launch")).toBe(false);
		const set = brandSettingsFromEnv({
			MENTAZIA_LAUNCH_DATE: "2027-01-12",
			PRESS_CONTACT_EMAIL: "presse@mentazia.com",
			BRAND_SAME_AS: "https://www.linkedin.com/company/mentazia, http://x.com/insecure https://x.com/mentazia",
		});
		expect(set.sameAs).toEqual(["https://www.linkedin.com/company/mentazia", "https://x.com/mentazia"]);
		const launch = officialFacts(set).find((fact) => fact.id === "launch");
		expect(launch?.value).toEqual({ fr: "12 janvier 2027", en: "January 12, 2027" });
		expect(JSON.stringify(brandFactsJson(set))).toContain('"sameAs":["https://www.linkedin.com/company/mentazia"');
		expect(brandFactsJson(SETTINGS)).not.toHaveProperty("sameAs");
		const wrong = brandSettingsFromEnv({ MENTAZIA_LAUNCH_DATE: "12/01/2027", PRESS_CONTACT_EMAIL: "nobody" });
		expect(wrong.launchDate).toBeNull();
		expect(wrong.pressEmail).toBe("contact@mentazia.com");
	});

	it("never publish an address, phone number or tax identifier", () => {
		const text = JSON.stringify([officialFacts(SETTINGS), brandFactsJson(SETTINGS), mentaziaLlmsTxt(SETTINGS)]);
		expect(text).not.toMatch(PRIVATE_DETAILS);
	});

	it("is a public page in both languages, with its own canonical, and in the sitemap", () => {
		expect(isMarketingPath("/presse")).toBe(true);
		expect(isMarketingPath("/en/press")).toBe(true);
		(
			[
				["fr", "/presse", "Mentazia en bref"],
				["en", "/en/press", "at a Glance"],
			] as const
		).forEach(([locale, path, title]) => {
			const head = runWithLocale(locale, () => pressHead());
			expect(head.links).toContainEqual({ rel: "canonical", href: `https://www.mentazia.com${path}` });
			expect(head.meta[0]).toEqual({ title: expect.stringContaining(title) });
		});
		expect(siteSitemap()).toContain("<loc>https://www.mentazia.com/presse</loc>");
		expect(siteSitemap()).toContain("<loc>https://www.mentazia.com/en/press</loc>");
	});
});
