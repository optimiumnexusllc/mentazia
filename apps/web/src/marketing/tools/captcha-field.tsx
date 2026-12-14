import { useRouter } from "@tanstack/react-router";
import { getLocale, tl } from "@workspace/i18n";

const WIDGET_SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js";
// A Turnstile site key: matches "0x4AAAAAAABkMYinukE8nzY", rejects '"><script>'.
// https://regex101.com/?flavor=javascript&regex=%5E%5B%5Cw-%5D%7B1%2C100%7D%24&flags=&testString=0x4AAAAAAABkMYinukE8nzY%0A%22%3E%3Cscript%3E
const SITE_KEY = /^[\w-]{1,100}$/;
// Characters with a meaning in HTML: matches "<" and '"' in '<a href="x">', nothing in "Bonjour".
// https://regex101.com/?flavor=javascript&regex=%5B%26%3C%3E%22%27%5D&flags=g&testString=%3Ca%20href%3D%22x%22%3E%0ABonjour
const HTML_SPECIAL = /[&<>"']/g;

function escapeHtml(text: string): string {
	return text.replace(HTML_SPECIAL, (char) => `&#${char.charCodeAt(0)};`);
}

/**
 * The anti-robot check of a public form, when Turnstile is configured: Cloudflare's own script
 * finds the box and adds its token to the form, so it works on pages sent without React. Its
 * markup is set as raw HTML: on a page React hydrates, React leaves the widget's frame alone.
 */
export function CaptchaField({ siteKey }: { siteKey?: string | null }) {
	// Parsed with the page, so the app's script policy runs it only with the page's nonce.
	const nonce = (useRouter({ warn: false }) as ReturnType<typeof useRouter> | undefined)?.options.ssr?.nonce;
	if (!siteKey || !SITE_KEY.test(siteKey)) return null;
	const noScript = escapeHtml(
		tl(
			"Activez JavaScript pour passer la vérification anti-robot, puis envoyez le formulaire.",
			"Turn on JavaScript to pass the anti-robot check, then send the form.",
		),
	);
	const html = [
		`<div class="cf-turnstile" data-sitekey="${siteKey}" data-language="${getLocale() === "en" ? "en" : "fr"}" data-theme="light" data-size="flexible"></div>`,
		`<script src="${WIDGET_SCRIPT}"${nonce ? ` nonce="${escapeHtml(nonce)}"` : ""} async defer></script>`,
		`<noscript><p class="text-sm text-muted-foreground">${noScript}</p></noscript>`,
	].join("");
	return <div className="sm:col-span-full" dangerouslySetInnerHTML={{ __html: html }} />;
}
