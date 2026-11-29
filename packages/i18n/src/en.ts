import { EN_GENERATED } from "./en.generated";
import { EN_EXTRA } from "./en-extra";

/** French source text → English. */
export const EN: Record<string, string> = { ...EN_GENERATED, ...EN_EXTRA };
