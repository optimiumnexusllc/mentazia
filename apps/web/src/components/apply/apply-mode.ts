import type { ApplyPreview } from "@workspace/lib/apply";

export type Mode = "draft" | "publish";

export interface DialogChoice<C extends string> {
	readonly channel: C | undefined;
	readonly mode: Mode;
	readonly confirmed: boolean;
}

/** What is sent: Edge only publishes, and GitHub only opens a pull request, which nothing publishes before it is merged. */
export function effectiveMode(preview: Pick<ApplyPreview, "channel" | "contentChange"> | null, mode: Mode): Mode {
	if (!preview?.contentChange) return mode;
	if (preview.channel === "edge") return "publish";
	if (preview.channel === "github") return "draft";
	return mode;
}

/** Another channel starts over as a draft: a consent given for one channel is not one for the next. */
export function withChannel<C extends string>(channel: C): DialogChoice<C> {
	return { channel, mode: "draft", confirmed: false };
}
