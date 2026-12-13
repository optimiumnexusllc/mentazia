/**
 * The same path rules on both sides: Mentazia keys pages by path, the
 * interceptor looks them up by the path it sees. Browser-safe.
 */

const MD_SUFFIX = ".md";
const INDEX_MD = "/index.md";
const MAX_PATH = 500;
// Trailing slashes of a path: "/about/" → "/about"; "/" stays "/" (handled apart).
// https://regex101.com/?flavor=javascript&regex=%5C%2F%2B%24&flags=gm&testString=%2Fabout%2F%0A%2Fabout
const TRAILING_SLASHES = /\/+$/;
// A path whose file can be written as is by the sync script: letters, digits, "/", "-", "_", "." and "~", no "..".
// Matches "/blog/2026-12_post.v2"; rejects "/a b", "/caf%C3%A9", "/a/../b".
// https://regex101.com/?flavor=javascript&regex=%5E(%3F!.*%5C.%5C.)%5B%2FA-Za-z0-9._~-%5D%2B%24&flags=gm&testString=%2Fblog%2F2026-12_post.v2%0A%2Fa%20b%0A%2Fcaf%25C3%25A9%0A%2Fa%2F..%2Fb
const STATIC_SAFE = /^(?!.*\.\.)[/A-Za-z0-9._~-]+$/;

/** "/about/" and "/about" are the same page; "" is the home page. */
export function normalizePath(pathname: string): string {
	const path = pathname.replace(TRAILING_SLASHES, "");
	return path.startsWith("/") ? path.slice(0, MAX_PATH) : `/${path}`.slice(0, MAX_PATH);
}

export function pathOfUrl(url: string): string {
	return normalizePath(new URL(url).pathname);
}

/** Where a page's Markdown is public: "/about" → "/about.md", the home page → "/index.md". */
export function markdownPath(path: string): string {
	const normal = normalizePath(path);
	return normal === "/" ? INDEX_MD : `${normal}${MD_SUFFIX}`;
}

/** The page a .md address stands for, or null when the address is not one. */
export function pageOfMarkdownPath(pathname: string): string | null {
	if (!pathname.endsWith(MD_SUFFIX)) return null;
	if (pathname === INDEX_MD) return "/";
	const page = pathname.slice(0, -MD_SUFFIX.length);
	return page && page !== "/" ? normalizePath(page) : null;
}

/** The file the sync script writes for a page ("about.md", "index.md"), or null when the path is not file-safe. */
export function staticFileName(path: string): string | null {
	const normal = normalizePath(path);
	if (!STATIC_SAFE.test(normal)) return null;
	return markdownPath(normal).slice(1);
}
