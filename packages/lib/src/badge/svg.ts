/**
 * The embeddable "Score GEO" badge. Self-contained SVG with no script, no
 * external reference and only digits and fixed words in it, so it is safe to
 * serve from the app's origin and to embed anywhere.
 */

export type BadgeTheme = "light" | "dark";
export type BadgeLocale = "fr" | "en";

export interface BadgeInput {
	score: number | null;
	grade: string | null;
	theme?: BadgeTheme;
	locale?: BadgeLocale;
}

const GRADE_COLORS: Record<string, string> = {
	A: "#047857",
	B: "#15803d",
	C: "#d97706",
	D: "#ea580c",
	E: "#b91c1c",
};

const ICON = `<g transform="translate(10 10) scale(0.28125)">
	<polygon points="117.59,86.20 86.20,117.59 41.80,117.59 10.41,86.20 10.41,41.80 41.80,10.41 86.20,10.41 117.59,41.80" fill="#4338ca" stroke="#4338ca" stroke-width="8" stroke-linejoin="round"/>
	<polyline points="38,86 38,44 64,74 90,44 90,86" fill="none" stroke="#fff" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"/>
	<circle cx="64" cy="36" r="7.5" fill="#f5b301"/>
</g>`;

export function badgeSvg(input: BadgeInput): string {
	const dark = input.theme === "dark";
	const bg = dark ? "#111827" : "#ffffff";
	const border = dark ? "#374151" : "#e5e7eb";
	const ink = dark ? "#f9fafb" : "#111827";
	const muted = dark ? "#9ca3af" : "#6b7280";
	const fr = input.locale !== "en";
	const valid = input.score !== null && Number.isFinite(input.score);
	const score = valid ? String(Math.max(0, Math.min(100, Math.round(input.score as number)))) : "—";
	const grade = input.grade && /^[A-E]$/.test(input.grade) ? input.grade : null;
	const gradeColor = grade ? GRADE_COLORS[grade] : muted;
	const title = fr ? `Score GEO Mentazia : ${score}/100` : `Mentazia GEO score: ${score}/100`;
	const caption = fr ? "Vérifié par Mentazia" : "Verified by Mentazia";

	return `<svg xmlns="http://www.w3.org/2000/svg" width="264" height="56" viewBox="0 0 264 56" role="img" aria-label="${title}">
<title>${title}</title>
<rect x="0.5" y="0.5" width="263" height="55" rx="10" fill="${bg}" stroke="${border}"/>
${ICON}
<text x="56" y="25" font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif" font-size="13" font-weight="700" fill="${ink}">Score GEO</text>
<text x="56" y="41" font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif" font-size="10" fill="${muted}">${caption}</text>
<text x="${grade ? 214 : 250}" y="36" text-anchor="end" font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif" font-size="22" font-weight="800" fill="${ink}">${score}</text>
${
	grade
		? `<rect x="222" y="16" width="28" height="24" rx="6" fill="${gradeColor}"/>
<text x="236" y="33" text-anchor="middle" font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif" font-size="14" font-weight="800" fill="#ffffff">${grade}</text>`
		: ""
}
</svg>`;
}
