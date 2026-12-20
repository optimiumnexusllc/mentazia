/**
 * The app's share image (/api/og): the deployment's brand, tagline and
 * description, in French or English. Nothing in the address is drawn, so the
 * image cannot be made to say something on the brand's behalf, and the few
 * variants are drawn once per process.
 */
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { DEFAULT_APP_NAME } from "@workspace/config/constants";
import type { Deployment } from "@workspace/config/types";
import { getDeployment } from "@workspace/deployment";
import { type Locale, translateTo } from "@workspace/i18n";
import { DEFAULT_DESCRIPTION, DEFAULT_TAGLINE, type OgImageOptions } from "@workspace/og/render";
import { iconDataUri as mentaziaIcon } from "./og-icon";

export type OgPngRenderer = (options: OgImageOptions) => Promise<Uint8Array>;

const publicDir = new URL("../../public/", import.meta.url);
const ICON_TYPES: Record<string, string> = {
	".svg": "image/svg+xml",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
};
const ICON_TIMEOUT_MS = 3000;

function readPublicIcon(pathname: string): string | undefined {
	try {
		const buffer = readFileSync(new URL(`.${pathname}`, publicDir));
		const type = ICON_TYPES[extname(pathname).toLowerCase()] ?? "image/png";
		return `data:${type};base64,${buffer.toString("base64")}`;
	} catch {
		return undefined;
	}
}

/** A whitelabel deployment's own icon, from its public folder or its configured address. */
async function brandingIcon(iconPath: string, appUrl: string): Promise<string | undefined> {
	if (iconPath.startsWith("/")) return readPublicIcon(iconPath);
	try {
		const response = await fetch(new URL(iconPath, appUrl), { signal: AbortSignal.timeout(ICON_TIMEOUT_MS) });
		if (!response.ok) return undefined;
		const type = response.headers.get("content-type") || "image/png";
		return `data:${type};base64,${Buffer.from(await response.arrayBuffer()).toString("base64")}`;
	} catch {
		return undefined;
	}
}

async function cardOptions(deployment: Deployment, locale: Locale, forceDefault: boolean): Promise<OgImageOptions> {
	const { branding } = deployment;
	const appName = forceDefault ? DEFAULT_APP_NAME : branding.name;
	const isDefault = appName === DEFAULT_APP_NAME;
	return {
		appName,
		title: translateTo(locale, DEFAULT_TAGLINE),
		description: translateTo(locale, DEFAULT_DESCRIPTION),
		accentColors: isDefault ? undefined : branding.chartColors.slice(0, 4),
		iconDataUri: isDefault
			? mentaziaIcon()
			: branding.icon
				? await brandingIcon(branding.icon, branding.url)
				: undefined,
		url: branding.url,
	};
}

const drawn = new Map<string, Promise<Uint8Array>>();

/** The share image for `url`: only `lang=en` and `defaultBranding=true` are read from it. */
export async function appOgImageResponse(
	url: URL,
	render: OgPngRenderer,
	deployment: Deployment = getDeployment(),
	cache: Map<string, Promise<Uint8Array>> = drawn,
): Promise<Response> {
	const locale: Locale = url.searchParams.get("lang") === "en" ? "en" : "fr";
	const forceDefault = url.searchParams.get("defaultBranding") === "true";
	const key = `${locale}:${forceDefault}`;
	let png = cache.get(key);
	if (!png) {
		png = cardOptions(deployment, locale, forceDefault).then(render);
		cache.set(key, png);
		png.catch(() => cache.delete(key));
	}
	return new Response(new Uint8Array(await png), {
		headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
	});
}
