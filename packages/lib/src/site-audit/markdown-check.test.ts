import { describe, expect, it } from "vitest";
import { llmsMarkdownLinks, markdownAlternate, markdownVersionCheck } from "./markdown-check";

const page = "https://www.example.com/";
const html = (head: string) => `<html><head>${head}</head><body></body></html>`;

describe("markdown version check", () => {
	it("passes when the head announces a Markdown alternate, made absolute", () => {
		const result = markdownVersionCheck(
			html('<link rel="alternate" type="text/markdown" href="/index.md" title="Markdown">'),
			page,
			null,
		);
		expect(result).toEqual({
			status: "pass",
			details: { alternate: "https://www.example.com/index.md", llmsLinks: 0 },
		});
	});

	it("ignores other alternates, links in the body and unsafe addresses", () => {
		expect(markdownAlternate(html('<link rel="alternate" hreflang="en" href="/en/">'), page)).toBeNull();
		expect(
			markdownAlternate(html('<link rel="alternate" type="text/markdown" href="javascript:alert(1)">'), page),
		).toBeNull();
		expect(
			markdownAlternate(
				'<html><head></head><body><link rel="alternate" type="text/markdown" href="/x.md"></body>',
				page,
			),
		).toBeNull();
	});

	it("passes when llms.txt links to Markdown versions", () => {
		const llms = [
			"# Café",
			"- [Guide](https://www.example.com/guide.md): tout savoir",
			"- [Tarifs](https://www.example.com/?p=4&format=md)",
			"- [Contact](https://www.example.com/contact/)",
			"- [Notes](https://www.example.com/notes.md#top)",
		].join("\n");
		const markdownLinks = 3;
		expect(llmsMarkdownLinks(llms)).toBe(markdownLinks);
		expect(markdownVersionCheck(html(""), page, llms)).toMatchObject({
			status: "pass",
			details: { llmsLinks: markdownLinks },
		});
	});

	it("only warns when neither is there, or the homepage could not be read", () => {
		expect(markdownVersionCheck(html(""), page, "- [Contact](https://www.example.com/contact/)").status).toBe("warn");
		expect(markdownVersionCheck(null, page, null)).toEqual({
			status: "warn",
			details: { alternate: "", llmsLinks: 0 },
		});
	});
});
