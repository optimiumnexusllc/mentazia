/**
 * The page's script nonce. server.ts draws one per request and holds it in an
 * AsyncLocalStorage it parks on globalThis, so this isomorphic module never
 * imports a Node built-in into the browser bundle. On the client, TanStack
 * reads it back from the `csp-nonce` meta tag it renders.
 */
import { createIsomorphicFn } from "@tanstack/react-start";

export const CSP_NONCE_STORE = "__mentaziaCspNonce";

interface NonceStore {
	getStore(): string | undefined;
}

export const currentCspNonce = createIsomorphicFn()
	.server((): string | undefined =>
		(globalThis as unknown as Record<string, NonceStore | undefined>)[CSP_NONCE_STORE]?.getStore(),
	)
	.client((): string | undefined => undefined);
