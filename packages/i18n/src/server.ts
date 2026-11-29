import { AsyncLocalStorage } from "node:async_hooks";
import { type Locale, setServerLocaleResolver } from "./locale";

const storage = new AsyncLocalStorage<Locale>();
setServerLocaleResolver(() => storage.getStore());

/** Runs a request's work with its locale, so server rendering and emails use the visitor's language. */
export function runWithLocale<T>(locale: Locale, fn: () => T): T {
	return storage.run(locale, fn);
}
