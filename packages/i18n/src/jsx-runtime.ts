import * as runtime from "react/jsx-runtime";
import { localizeProps } from "./localize-props";

export const Fragment = runtime.Fragment;

export function jsx(type: React.ElementType, props: Record<string, unknown>, key?: React.Key) {
	return runtime.jsx(type, localizeProps(type, props), key);
}

export function jsxs(type: React.ElementType, props: Record<string, unknown>, key?: React.Key) {
	return runtime.jsxs(type, localizeProps(type, props), key);
}
