import { getLocale } from "./locale";
import { translateTo } from "./translate";

/** Props that carry text a person reads, on DOM elements and on our own components alike. */
const TEXT_PROPS = [
	"placeholder",
	"title",
	"aria-label",
	"alt",
	"label",
	"description",
	"tooltip",
	"emptyMessage",
	"heading",
	"subtitle",
	"pageTitle",
	"pageDescription",
	"infoContent",
	"helperText",
	"buttonText",
	"confirmText",
	"cancelText",
	"emptyTitle",
	"emptyDescription",
	"action",
] as const;

const SKIP_TYPES = new Set(["script", "style", "code", "pre", "textarea"]);

/**
 * Translates the readable strings in an element's props at creation time. Every JSX element in
 * the app goes through here, so module-level labels and strings passed down through components
 * are translated where they are finally rendered, with no per-string wrapping in the source.
 */
export function localizeProps(type: unknown, props: Record<string, unknown>): Record<string, unknown> {
	const locale = getLocale();
	if (locale === "fr" || !props || (typeof type === "string" && SKIP_TYPES.has(type))) return props;

	let out = props;
	const edit = (key: string, value: unknown) => {
		if (out === props) out = { ...props };
		out[key] = value;
	};

	const children = props.children;
	if (typeof children === "string") {
		const translated = translateTo(locale, children);
		if (translated !== children) edit("children", translated);
	} else if (Array.isArray(children)) {
		let changed = false;
		const translated = children.map((child) => {
			if (typeof child !== "string") return child;
			const next = translateTo(locale, child);
			if (next !== child) changed = true;
			return next;
		});
		if (changed) edit("children", translated);
	}

	for (const key of TEXT_PROPS) {
		const value = props[key];
		if (typeof value !== "string") continue;
		const translated = translateTo(locale, value);
		if (translated !== value) edit(key, translated);
	}
	return out;
}
