/**
 * Marks a page's head leaves for the server (static-html.ts), which removes
 * them before sending. Kept apart so page heads, which run in the browser too,
 * do not pull in the server's delivery code.
 */

/** The page can be served without JavaScript. */
export const STATIC_META = { name: "mentazia:static", content: "1" } as const;
// The rendered tag, whatever else it carries: TanStack adds the request's CSP nonce to every head tag.
// Matches '<meta name="mentazia:static" content="1" nonce="a"/>' and '<meta content="1" name="mentazia:static">', not '<meta name="mentazia:static-x" content="1"/>'.
// https://regex101.com/?flavor=javascript&regex=%3Cmeta%5Cb%28%3F%3D%5B%5E%3E%5D%2A%5Csname%3D%22mentazia%3Astatic%22%29%28%3F%3D%5B%5E%3E%5D%2A%5Cscontent%3D%221%22%29%5B%5E%3E%5D%2A%3E&flags=&testString=%3Cmeta%20name%3D%22mentazia%3Astatic%22%20content%3D%221%22%20nonce%3D%22a%22%2F%3E%0A%3Cmeta%20content%3D%221%22%20name%3D%22mentazia%3Astatic%22%3E%0A%3Cmeta%20name%3D%22mentazia%3Astatic-x%22%20content%3D%221%22%2F%3E
export const STATIC_MARKER = /<meta\b(?=[^>]*\sname="mentazia:static")(?=[^>]*\scontent="1")[^>]*>/;
/** The page shows one visitor's own data (a tool's result): it must never be cached for others. */
export const PRIVATE_META = { name: "mentazia:private", content: "1" } as const;
// The same for the private marker: matches '<meta name="mentazia:private" content="1" nonce="a"/>', not '<meta name="mentazia:static" content="1"/>'.
// https://regex101.com/?flavor=javascript&regex=%3Cmeta%5Cb%28%3F%3D%5B%5E%3E%5D%2A%5Csname%3D%22mentazia%3Aprivate%22%29%28%3F%3D%5B%5E%3E%5D%2A%5Cscontent%3D%221%22%29%5B%5E%3E%5D%2A%3E&flags=&testString=%3Cmeta%20name%3D%22mentazia%3Aprivate%22%20content%3D%221%22%20nonce%3D%22a%22%2F%3E%0A%3Cmeta%20name%3D%22mentazia%3Astatic%22%20content%3D%221%22%2F%3E
export const PRIVATE_MARKER = /<meta\b(?=[^>]*\sname="mentazia:private")(?=[^>]*\scontent="1")[^>]*>/;

/** Response headers of a page showing one visitor's own data: never kept by a shared cache, never indexed. */
export const NOT_KEPT_HEADERS = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } as const;
