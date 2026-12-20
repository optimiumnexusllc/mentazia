/**
 * An in-memory stand-in for the parts of the Stripe API the billing console uses, for tests. It keeps
 * idempotency like Stripe (same key, same response), moves lookup keys on `transfer_lookup_key`, and returns
 * a webhook secret only on creation.
 */

import Stripe from "stripe";

/** A real SDK client that never calls the network, for signing and verifying test webhook deliveries. */
export function offlineStripe(): Stripe {
	return new Stripe("sk_test_placeholder0000");
}

export interface FakePrice {
	id: string;
	lookup_key: string | null;
	active: boolean;
	currency: string;
	unit_amount: number;
	recurring: { interval: "month" | "year" };
	currency_options: Record<string, { unit_amount: number }>;
	product: string;
	metadata: Record<string, string>;
	livemode: boolean;
}

export interface FakeProduct {
	id: string;
	name: string;
	active: boolean;
	metadata: Record<string, string>;
}

export interface FakeEndpoint {
	id: string;
	url: string;
	status: "enabled" | "disabled";
	enabled_events: string[];
	api_version: string | null;
	metadata: Record<string, string>;
	livemode: boolean;
}

export interface FakeCall {
	method: string;
	params: unknown;
	idempotencyKey?: string;
}

function paged<T>(data: T[]) {
	const result = Promise.resolve({ object: "list", data, has_more: false });
	return Object.assign(result, { autoPagingToArray: async () => data });
}

export class FakeStripe {
	prices: FakePrice[] = [];
	products: FakeProduct[] = [];
	endpoints: FakeEndpoint[] = [];
	subscriptionsByPrice = new Map<string, { status: string }[]>();
	account: Partial<Stripe.Account> | Error = { id: "acct_test", country: "CI", charges_enabled: true };
	/** The default customer portal configuration; null when none was saved in the dashboard. */
	portal: { id: string; proration_behavior: string | null } | null = {
		id: "bpc_default",
		proration_behavior: "always_invoice",
	};
	calls: FakeCall[] = [];
	failOn: string | null = null;
	private seq = 0;
	private idempotent = new Map<string, unknown>();

	private nextId(prefix: string): string {
		this.seq += 1;
		return `${prefix}_${this.seq}`;
	}

	private record(method: string, params: unknown, options?: { idempotencyKey?: string }) {
		this.calls.push({ method, params, idempotencyKey: options?.idempotencyKey });
		if (this.failOn === method) throw new Error(`${method} failed`);
	}

	private once<T>(key: string | undefined, make: () => T): T {
		if (!key) return make();
		if (!this.idempotent.has(key)) this.idempotent.set(key, make());
		return this.idempotent.get(key) as T;
	}

	private expandPrice(price: FakePrice) {
		const product = this.products.find((candidate) => candidate.id === price.product);
		return { ...price, object: "price", product: product ? { ...product, object: "product" } : price.product };
	}

	asClient() {
		return {
			prices: {
				list: (params: { lookup_keys?: string[]; active?: boolean; product?: string }) => {
					this.record("prices.list", params);
					const data = this.prices
						.filter((price) => !params.lookup_keys || params.lookup_keys.includes(price.lookup_key ?? ""))
						.filter((price) => !params.product || price.product === params.product)
						.filter((price) => params.active === undefined || price.active === params.active)
						.map((price) => this.expandPrice(price));
					return paged(data);
				},
				create: async (params: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
					this.record("prices.create", params, options);
					return this.once(options?.idempotencyKey, () => {
						if (params.transfer_lookup_key) {
							this.prices = this.prices.map((price) =>
								price.lookup_key === params.lookup_key ? { ...price, lookup_key: null } : price,
							);
						}
						const price: FakePrice = {
							id: this.nextId("price"),
							lookup_key: (params.lookup_key as string) ?? null,
							active: true,
							currency: params.currency as string,
							unit_amount: params.unit_amount as number,
							recurring: params.recurring as FakePrice["recurring"],
							currency_options: (params.currency_options as FakePrice["currency_options"]) ?? {},
							product: params.product as string,
							metadata: (params.metadata as Record<string, string>) ?? {},
							livemode: false,
						};
						this.prices.push(price);
						return this.expandPrice(price);
					});
				},
				update: async (id: string, params: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
					this.record("prices.update", { id, ...params }, options);
					const price = this.prices.find((candidate) => candidate.id === id);
					if (!price) throw new Error(`No such price: ${id}`);
					if (params.active !== undefined) price.active = params.active as boolean;
					if (params.metadata) price.metadata = { ...price.metadata, ...(params.metadata as Record<string, string>) };
					if (params.currency_options) {
						price.currency_options = {
							...price.currency_options,
							...(params.currency_options as FakePrice["currency_options"]),
						};
					}
					return this.expandPrice(price);
				},
			},
			products: {
				list: (params: unknown) => {
					this.record("products.list", params);
					return paged(this.products.map((product) => ({ ...product, object: "product" })));
				},
				create: async (
					params: { name: string; metadata: Record<string, string> },
					options?: { idempotencyKey?: string },
				) => {
					this.record("products.create", params, options);
					return this.once(options?.idempotencyKey, () => {
						const product: FakeProduct = {
							id: this.nextId("prod"),
							name: params.name,
							active: true,
							metadata: params.metadata,
						};
						this.products.push(product);
						return product;
					});
				},
				update: async (id: string, params: { active?: boolean }, options?: { idempotencyKey?: string }) => {
					this.record("products.update", { id, ...params }, options);
					const product = this.products.find((candidate) => candidate.id === id);
					if (!product) throw new Error(`No such product: ${id}`);
					if (params.active !== undefined) product.active = params.active;
					return product;
				},
			},
			subscriptions: {
				list: (params: { price: string }) => {
					this.record("subscriptions.list", params);
					return paged(this.subscriptionsByPrice.get(params.price) ?? []);
				},
			},
			webhookEndpoints: {
				list: async (params: unknown) => {
					this.record("webhookEndpoints.list", params);
					return { object: "list", data: this.endpoints.map((endpoint) => ({ ...endpoint })), has_more: false };
				},
				create: async (params: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
					this.record("webhookEndpoints.create", params, options);
					return this.once(options?.idempotencyKey, () => {
						const endpoint: FakeEndpoint = {
							id: this.nextId("we"),
							url: params.url as string,
							status: "enabled",
							enabled_events: [...(params.enabled_events as string[])],
							api_version: (params.api_version as string) ?? null,
							metadata: (params.metadata as Record<string, string>) ?? {},
							livemode: false,
						};
						this.endpoints.push(endpoint);
						return { ...endpoint, secret: `whsec_fake${this.seq}` };
					});
				},
				update: async (id: string, params: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
					this.record("webhookEndpoints.update", { id, ...params }, options);
					const endpoint = this.endpoints.find((candidate) => candidate.id === id);
					if (!endpoint) throw new Error(`No such webhook endpoint: ${id}`);
					if (params.url) endpoint.url = params.url as string;
					if (params.enabled_events) endpoint.enabled_events = [...(params.enabled_events as string[])];
					if (params.disabled === false) endpoint.status = "enabled";
					if (params.metadata) endpoint.metadata = params.metadata as Record<string, string>;
					return { ...endpoint };
				},
				del: async (id: string) => {
					this.record("webhookEndpoints.del", { id });
					this.endpoints = this.endpoints.filter((endpoint) => endpoint.id !== id);
					return { id, deleted: true };
				},
			},
			billingPortal: {
				configurations: {
					list: async (params: unknown) => {
						this.record("billingPortal.configurations.list", params);
						const portal = this.portal;
						const data = portal
							? [
									{
										id: portal.id,
										features: { subscription_update: { proration_behavior: portal.proration_behavior } },
									},
								]
							: [];
						return { object: "list", data, has_more: false };
					},
					update: async (id: string, params: Record<string, unknown>, options?: { idempotencyKey?: string }) => {
						this.record("billingPortal.configurations.update", { id, ...params }, options);
						const features = params.features as { subscription_update?: { proration_behavior?: string } } | undefined;
						const proration = features?.subscription_update?.proration_behavior;
						if (this.portal?.id === id && proration) this.portal.proration_behavior = proration;
						return { id };
					},
				},
			},
			accounts: {
				retrieve: async () => {
					this.record("accounts.retrieve", null);
					if (this.account instanceof Error) throw this.account;
					return this.account;
				},
			},
			tax: {
				settings: {
					retrieve: async () => {
						this.record("tax.settings.retrieve", null);
						return { status: "pending" };
					},
				},
			},
		};
	}

	/** Typed as the real client for code that takes one; only the methods above exist. */
	asStripe<T>(): T {
		return this.asClient() as unknown as T;
	}

	callsTo(method: string): FakeCall[] {
		return this.calls.filter((call) => call.method === method);
	}
}
