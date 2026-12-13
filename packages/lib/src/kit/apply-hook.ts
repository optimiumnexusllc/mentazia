/**
 * The one place the kit hands an asset to the apply channel (WordPress plugin,
 * hosted files). That channel registers its `applyAsset` here; until it does,
 * every asset stays "copy, download, or hand to GEO services".
 */

import type { KitAssetKind } from "../db/schema-kit";

/** "auto" lets the channel pick (WordPress when linked, else hosted files). */
export type ApplyMode = "auto" | "wordpress" | "hosted" | "manual";

export interface ApplyOutcome {
	ok: boolean;
	/** Short error code the app explains ("no-channel", "not-supported", …). */
	code?: string;
	via?: string;
}

export interface ApplyChannel {
	apply: (brandId: string, assetId: string, mode: ApplyMode) => Promise<unknown>;
	/** Which kinds it can put on a site; all of them when absent. */
	supports?: (kind: KitAssetKind) => boolean;
}

let channel: ApplyChannel | null = null;

export function registerApplyChannel(next: ApplyChannel | null): void {
	channel = next;
}

export function canApply(kind: KitAssetKind): boolean {
	if (!channel) return false;
	return channel.supports ? channel.supports(kind) : true;
}

/** The first of these keys that holds a string. */
function firstString(value: Record<string, unknown>, keys: readonly string[]): string | undefined {
	const found = keys.map((key) => value[key]).find((item) => typeof item === "string");
	return typeof found === "string" ? found : undefined;
}

function outcomeOf(result: unknown): ApplyOutcome {
	if (result && typeof result === "object" && "ok" in result) {
		const value = result as Record<string, unknown>;
		const code = firstString(value, ["code", "error"]);
		const via = firstString(value, ["via", "appliedVia"]);
		return { ok: value.ok === true, ...(code ? { code } : {}), ...(via ? { via } : {}) };
	}
	return { ok: result !== false };
}

export async function applyKitAsset(
	brandId: string,
	assetId: string,
	kind: KitAssetKind,
	mode: ApplyMode = "auto",
): Promise<ApplyOutcome> {
	if (!channel) return { ok: false, code: "no-channel" };
	if (!canApply(kind)) return { ok: false, code: "not-supported" };
	try {
		return outcomeOf(await channel.apply(brandId, assetId, mode));
	} catch (error) {
		return { ok: false, code: error instanceof Error ? error.message.slice(0, MAX_CODE) : "error" };
	}
}

const MAX_CODE = 200;
