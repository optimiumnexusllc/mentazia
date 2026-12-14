import { createServerFn } from "@tanstack/react-start";
import { type BrandSettings, brandSettingsFromEnv } from "./facts";

/** The owner's launch settings, read on the server so the page and its Markdown agree. */
export const getBrandSettingsFn = createServerFn({ method: "GET" }).handler(
	async (): Promise<BrandSettings> => brandSettingsFromEnv(),
);
