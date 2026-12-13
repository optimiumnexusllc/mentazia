/** The events an organization can subscribe to, and the envelope every delivery carries. */

export const WEBHOOK_EVENT_TYPES = [
	"alert.created",
	"report.ready",
	"visibility.dropped",
	"prompt.won",
	"prompt.lost",
	"kit.applied",
] as const;

export type WebhookEventType = (typeof WEBHOOK_EVENT_TYPES)[number];

/** Sent by the "send a test" button only; nobody subscribes to it. */
export const PING_EVENT = "ping";

export function isWebhookEventType(value: string): value is WebhookEventType {
	return (WEBHOOK_EVENT_TYPES as readonly string[]).includes(value);
}

export interface WebhookEnvelope {
	id: string;
	type: WebhookEventType | typeof PING_EVENT;
	createdAt: string;
	organizationId: string;
	brand: { id: string; name: string } | null;
	data: Record<string, unknown>;
}

export function shouldReceive(
	endpoint: { events: readonly string[]; brandIds: readonly string[]; enabled: boolean },
	event: { type: string; brandId: string | null },
): boolean {
	if (!endpoint.enabled || !endpoint.events.includes(event.type)) return false;
	if (endpoint.brandIds.length === 0) return true;
	return event.brandId !== null && endpoint.brandIds.includes(event.brandId);
}
