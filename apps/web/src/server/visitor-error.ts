/**
 * An error whose message was written for the visitor of a public tool, in their language:
 * the only kind of error whose message reaches them (public-tools.ts). `status` is the
 * HTTP status the page is drawn with.
 */
export class VisitorError extends Error {
	readonly status: number;

	constructor(message: string, status = VisitorError.UNPROCESSABLE) {
		super(message);
		this.name = "VisitorError";
		this.status = status;
	}

	static readonly UNPROCESSABLE = 422;
	static readonly TOO_MANY = 429;
	static readonly FAILED = 500;
	static readonly UNAVAILABLE = 503;
}
