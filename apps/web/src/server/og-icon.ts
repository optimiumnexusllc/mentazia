import { readFileSync } from "node:fs";

/** The square Mentazia icon embedded in every share image (read once, server only). */
const ICON_FILE = new URL("../../public/icons/mentazia-icon-192.png", import.meta.url);
export const NOT_FOUND = 404;

let icon: string | undefined;
export function iconDataUri(): string | undefined {
	if (icon !== undefined) return icon;
	try {
		icon = `data:image/png;base64,${readFileSync(ICON_FILE).toString("base64")}`;
	} catch {
		icon = "";
	}
	return icon || undefined;
}
