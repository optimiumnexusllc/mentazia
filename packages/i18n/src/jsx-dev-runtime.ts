import * as runtime from "react/jsx-dev-runtime";
import { localizeProps } from "./localize-props";

export const Fragment = runtime.Fragment;

export function jsxDEV(
	type: React.ElementType,
	props: Record<string, unknown>,
	key: React.Key | undefined,
	isStaticChildren: boolean,
	source?: unknown,
	self?: unknown,
) {
	// biome-ignore lint/suspicious/noExplicitAny: React's dev signature types its last two arguments loosely.
	return (runtime.jsxDEV as any)(type, localizeProps(type, props), key, isStaticChildren, source, self);
}
