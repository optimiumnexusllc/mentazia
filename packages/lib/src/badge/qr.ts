/**
 * Mentazia's branded QR code: rounded indigo modules, custom finder eyes and the
 * octagon logo in the middle. Error correction is at its highest level (H, 30 %),
 * which is what lets the logo cover the center and the code still scan.
 *
 * The SVG is self-contained (no script, no external reference), so it is safe to
 * serve from the app's origin, to print, and to convert to PNG in a browser.
 */

import QRCode from "qrcode";

export interface QrMatrix {
	size: number;
	isDark(row: number, col: number): boolean;
}

/** Only links to an https page (or a local dev server) are ever encoded. */
export function assertQrUrl(url: string): URL {
	const parsed = new URL(url);
	const local = parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
	if (parsed.protocol !== "https:" && !local) throw new Error("QR codes only link to https pages");
	if (parsed.username || parsed.password) throw new Error("QR codes never carry credentials");
	return parsed;
}

/** Below version 6 (41×41) the logo hides too large a share of the data for strict decoders. */
const MIN_VERSION = 6;

export function qrMatrix(text: string): QrMatrix {
	const auto = QRCode.create(text, { errorCorrectionLevel: "H" });
	const { modules } =
		auto.version >= MIN_VERSION ? auto : QRCode.create(text, { errorCorrectionLevel: "H", version: MIN_VERSION });
	return { size: modules.size, isDark: (row, col) => Boolean(modules.get(row, col)) };
}

const QUIET = 4;
const INDIGO = "#4338ca";
const INDIGO_DARK = "#3127a8";
const INDIGO_LIGHT = "#5b4cf0";
const GOLD = "#f5b301";

/** Finder patterns sit in three corners, 7×7 each; they are drawn as shapes, not dots. */
export function inFinder(row: number, col: number, size: number): boolean {
	const near = (v: number, origin: number) => v >= origin && v < origin + 7;
	return (
		(near(row, 0) && near(col, 0)) || (near(row, 0) && near(col, size - 7)) || (near(row, size - 7) && near(col, 0))
	);
}

/** The modules left clear for the logo: a centered square, about a fifth of the side. */
export function logoZone(size: number): { start: number; end: number } {
	let side = Math.round(size * 0.2);
	if (side % 2 !== size % 2) side += 1;
	const start = (size - side) / 2;
	return { start, end: start + side };
}

/** A finder eye: a solid 7×7 ring and a 3×3 center, rounded but keeping the 1:1:3:1:1 proportions scanners look for. */
function eye(x: number, y: number): string {
	return `<rect x="${x}" y="${y}" width="7" height="7" rx="${EYE_RX}" fill="${INDIGO_DARK}"/>
<rect x="${x + 1}" y="${y + 1}" width="5" height="5" rx="${EYE_RX * 0.6}" fill="#ffffff"/>
<rect x="${x + 2}" y="${y + 2}" width="3" height="3" rx="${EYE_RX * 0.45}" fill="${INDIGO_DARK}"/>`;
}

/** Rounder corners than this make strict decoders (OpenCV and the like) miss the eyes. */
const EYE_RX = 1;

/** The octagon mark, drawn in a 128-unit box and scaled into `side` modules at (x, y). */
function logo(x: number, y: number, side: number): string {
	const scale = side / 128;
	return `<g transform="translate(${x} ${y}) scale(${scale.toFixed(5)})">
<polygon points="117.59,86.20 86.20,117.59 41.80,117.59 10.41,86.20 10.41,41.80 41.80,10.41 86.20,10.41 117.59,41.80" fill="url(#mz-g)" stroke="url(#mz-g)" stroke-width="8" stroke-linejoin="round"/>
<polyline points="38,86 38,44 64,74 90,44 90,86" fill="none" stroke="#ffffff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="64" cy="36" r="7.5" fill="${GOLD}"/>
</g>`;
}

export interface QrSvgOptions {
	/** Rendered width and height in pixels; the drawing is vector, so any size stays sharp. */
	size?: number;
	/** Draws the white rounded card behind the code (off when embedding in another layout). */
	background?: boolean;
}

/** The QR code's inner drawing in module units, for embedding in a larger SVG. */
export function qrBody(url: string): { body: string; modules: number } {
	assertQrUrl(url);
	const matrix = qrMatrix(url);
	const n = matrix.size;
	const zone = logoZone(n);
	const dots: string[] = [];
	for (let row = 0; row < n; row++) {
		for (let col = 0; col < n; col++) {
			if (!matrix.isDark(row, col) || inFinder(row, col, n)) continue;
			// One module of margin around the logo keeps the edge clean.
			const inLogo = row >= zone.start - 1 && row < zone.end + 1 && col >= zone.start - 1 && col < zone.end + 1;
			if (inLogo) continue;
			dots.push(`<rect x="${col + QUIET + 0.05}" y="${row + QUIET + 0.05}" width="0.9" height="0.9" rx="0.32"/>`);
		}
	}
	const side = zone.end - zone.start;
	const plate = zone.start + QUIET - 0.5;
	const body = `<defs><linearGradient id="mz-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${INDIGO_LIGHT}"/><stop offset="1" stop-color="${INDIGO_DARK}"/></linearGradient></defs>
<g fill="${INDIGO_DARK}">${dots.join("")}</g>
${eye(QUIET, QUIET)}${eye(QUIET + n - 7, QUIET)}${eye(QUIET, QUIET + n - 7)}
<rect x="${plate}" y="${plate}" width="${side + 1}" height="${side + 1}" rx="1.6" fill="#ffffff"/>
${logo(zone.start + QUIET, zone.start + QUIET, side)}`;
	return { body, modules: n + QUIET * 2 };
}

export function qrSvg(url: string, options: QrSvgOptions = {}): string {
	const { body, modules } = qrBody(url);
	const px = options.size ?? 512;
	const background =
		options.background === false ? "" : `<rect width="${modules}" height="${modules}" rx="2.4" fill="#ffffff"/>`;
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${modules} ${modules}" shape-rendering="geometricPrecision" role="img" aria-label="QR code Mentazia">
<title>QR code Mentazia</title>
${background}
${body}
</svg>`;
}

export interface StickerInput {
	url: string;
	score: number | null;
	grade: string | null;
	locale?: "fr" | "en";
}

function escapeXml(value: string): string {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

/**
 * A print-ready card (shop window, flyer, business card back): the score, the QR
 * code and the address it opens, printed in full so anyone can check where a
 * scan leads before trusting it.
 */
export function stickerSvg(input: StickerInput): string {
	const fr = input.locale !== "en";
	const { body, modules } = qrBody(input.url);
	const width = 600;
	const height = 820;
	const qrSize = 440;
	const scale = qrSize / modules;
	const score = input.score === null ? "—" : String(Math.max(0, Math.min(100, Math.round(input.score))));
	const grade = input.grade && /^[A-E]$/.test(input.grade) ? input.grade : null;
	const parsed = assertQrUrl(input.url);
	const shown = escapeXml(`${parsed.host}${parsed.pathname}`);
	const font = "Inter,Segoe UI,Helvetica,Arial,sans-serif";
	const line1 = fr ? "Scannez pour vérifier ce score" : "Scan to verify this score";
	const line2 = fr ? "et testez gratuitement votre propre site" : "and test your own site for free";
	return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${fr ? "Score GEO vérifié par Mentazia" : "GEO score verified by Mentazia"}">
<rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="36" fill="#ffffff" stroke="#e5e7eb" stroke-width="2"/>
<rect x="1" y="1" width="${width - 2}" height="132" rx="36" fill="${INDIGO}"/>
<rect x="1" y="100" width="${width - 2}" height="34" fill="${INDIGO}"/>
<g transform="translate(44 34) scale(0.5)">
<polygon points="117.59,86.20 86.20,117.59 41.80,117.59 10.41,86.20 10.41,41.80 41.80,10.41 86.20,10.41 117.59,41.80" fill="#ffffff"/>
<polyline points="38,86 38,44 64,74 90,44 90,86" fill="none" stroke="${INDIGO}" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
<circle cx="64" cy="36" r="7.5" fill="${GOLD}"/>
</g>
<text x="124" y="70" font-family="${font}" font-size="26" font-weight="800" fill="#ffffff">Score GEO</text>
<text x="124" y="98" font-family="${font}" font-size="15" fill="#e0e7ff">${fr ? "Visibilité IA vérifiée par Mentazia" : "AI visibility verified by Mentazia"}</text>
<text x="${grade ? 470 : 556}" y="88" text-anchor="end" font-family="${font}" font-size="46" font-weight="800" fill="#ffffff">${score}</text>
${grade ? `<rect x="484" y="48" width="72" height="50" rx="12" fill="${GOLD}"/><text x="520" y="85" text-anchor="middle" font-family="${font}" font-size="32" font-weight="800" fill="#111827">${grade}</text>` : ""}
<g transform="translate(${(width - qrSize) / 2} 158) scale(${scale.toFixed(5)})">${body}</g>
<text x="${width / 2}" y="${158 + qrSize + 44}" text-anchor="middle" font-family="${font}" font-size="24" font-weight="700" fill="#111827">${line1}</text>
<text x="${width / 2}" y="${158 + qrSize + 76}" text-anchor="middle" font-family="${font}" font-size="18" fill="#4b5563">${line2}</text>
<text x="${width / 2}" y="${height - 40}" text-anchor="middle" font-family="${font}" font-size="15" fill="#6b7280">${shown}</text>
</svg>`;
}
