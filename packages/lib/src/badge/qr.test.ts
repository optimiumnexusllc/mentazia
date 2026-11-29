import { describe, expect, it } from "vitest";
import { assertQrUrl, inFinder, logoZone, qrBody, qrMatrix, qrSvg, stickerSvg } from "./qr";

const URL_OK = "https://app.mentazia.com/badge/Xk3pQ9vT2mLr8sWd?src=qr";

describe("assertQrUrl", () => {
	it("allows https and local development only", () => {
		expect(assertQrUrl(URL_OK).host).toBe("app.mentazia.com");
		expect(() => assertQrUrl("http://localhost:3000/badge/x")).not.toThrow();
		expect(() => assertQrUrl("http://app.mentazia.com/badge/x")).toThrow();
		expect(() => assertQrUrl("javascript:alert(1)")).toThrow();
		expect(() => assertQrUrl("https://user:pass@app.mentazia.com/")).toThrow();
	});
});

describe("qrMatrix", () => {
	it("uses at least version 6 so the logo never hides too much", () => {
		expect(qrMatrix("https://x.co").size).toBeGreaterThanOrEqual(41);
		expect(qrMatrix(URL_OK).size).toBeGreaterThanOrEqual(41);
	});

	it("is deterministic", () => {
		const a = qrMatrix(URL_OK);
		const b = qrMatrix(URL_OK);
		for (let i = 0; i < a.size; i++) expect(a.isDark(i, i)).toBe(b.isDark(i, i));
	});
});

describe("geometry", () => {
	it("finds the three finder patterns and nothing else", () => {
		expect(inFinder(0, 0, 41)).toBe(true);
		expect(inFinder(6, 40, 41)).toBe(true);
		expect(inFinder(40, 6, 41)).toBe(true);
		expect(inFinder(40, 40, 41)).toBe(false);
		expect(inFinder(20, 20, 41)).toBe(false);
	});

	it("centers a logo zone of about a fifth of the side", () => {
		for (const size of [41, 45, 49, 57]) {
			const { start, end } = logoZone(size);
			expect(start).toBe(size - end);
			expect((end - start) / size).toBeLessThan(0.25);
		}
	});
});

describe("qrSvg", () => {
	it("draws a self-contained SVG with the logo and no active content", () => {
		const svg = qrSvg(URL_OK, { size: 300 });
		expect(svg.startsWith("<svg")).toBe(true);
		expect(svg).toContain('width="300"');
		expect(svg).toContain("#f5b301");
		expect(svg).not.toMatch(/<script|href=|on\w+=|<image|<foreignObject/i);
	});

	it("refuses to encode an unsafe address", () => {
		expect(() => qrSvg("http://evil.example/")).toThrow();
	});

	it("reports the module count with its quiet zone", () => {
		expect(qrBody(URL_OK).modules).toBe(qrMatrix(URL_OK).size + 8);
	});
});

describe("stickerSvg", () => {
	it("prints the score, the call to action and the address in full", () => {
		const svg = stickerSvg({ url: URL_OK, score: 72.6, grade: "B" });
		expect(svg).toContain(">73<");
		expect(svg).toContain(">B<");
		expect(svg).toContain("Scannez pour vérifier ce score");
		expect(svg).toContain("app.mentazia.com/badge/Xk3pQ9vT2mLr8sWd");
		expect(svg).not.toMatch(/<script|href=|on\w+=/i);
	});

	it("speaks English and never prints an unexpected grade", () => {
		const svg = stickerSvg({ url: URL_OK, score: null, grade: "<x>", locale: "en" });
		expect(svg).toContain("Scan to verify this score");
		expect(svg).toContain(">—<");
		expect(svg).not.toContain("<x>");
	});
});
