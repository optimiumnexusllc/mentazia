import { createFileRoute } from "@tanstack/react-router";
import { corsPreflight, handleBrandMcpPost, mcpMethodNotAllowed, serveAsk, serveServerCard } from "@/server/agentic";
import { clientAddress } from "@/server/client-address";

/**
 * A brand's public MCP endpoint `/api/brand-mcp/<token>`, its Server Card at `…/server-card`
 * and its NLWeb endpoint at `…/ask`. A splat, since TanStack routes the bare path here too.
 */

function parts(splat: string | undefined): { token: string; rest: string } {
	const [token = "", ...rest] = (splat ?? "").split("/");
	return { token, rest: rest.join("/") };
}

const notFound = () =>
	Response.json({ jsonrpc: "2.0", id: null, error: { code: -32601, message: "Not Found" } }, { status: 404 });

async function post({ request, params }: { request: Request; params: { _splat?: string } }): Promise<Response> {
	const { token, rest } = parts(params._splat);
	const caller = clientAddress(request.headers);
	if (rest === "") return handleBrandMcpPost(token, request, caller);
	if (rest === "ask") return serveAsk(token, request, caller);
	return notFound();
}

async function get({ request, params }: { request: Request; params: { _splat?: string } }): Promise<Response> {
	const { token, rest } = parts(params._splat);
	const caller = clientAddress(request.headers);
	if (rest === "") return mcpMethodNotAllowed();
	if (rest === "server-card") return serveServerCard(token, caller, request);
	if (rest === "ask") return serveAsk(token, request, caller);
	return notFound();
}

export const Route = createFileRoute("/api/brand-mcp/$")({
	server: {
		handlers: {
			POST: post,
			GET: get,
			DELETE: () => mcpMethodNotAllowed(),
			OPTIONS: () => corsPreflight(),
		},
	},
});
