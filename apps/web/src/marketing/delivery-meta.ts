/**
 * Marks a page's head leaves for the server (static-html.ts), which removes
 * them before sending. Kept apart so page heads, which run in the browser too,
 * do not pull in the server's delivery code.
 */

/** The page can be served without JavaScript. */
export const STATIC_META = { name: "mentazia:static", content: "1" } as const;
export const STATIC_MARKER = `<meta name="${STATIC_META.name}" content="${STATIC_META.content}"/>`;
/** The page shows one visitor's own data (a tool's result): it must never be cached for others. */
export const PRIVATE_META = { name: "mentazia:private", content: "1" } as const;
export const PRIVATE_MARKER = `<meta name="${PRIVATE_META.name}" content="${PRIVATE_META.content}"/>`;

/** Response headers of a page showing one visitor's own data: never kept by a shared cache, never indexed. */
export const NOT_KEPT_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } as const;
