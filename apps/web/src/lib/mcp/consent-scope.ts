import { MCP_WRITE_SCOPE } from "@workspace/config/constants";

/** Writing is a separate yes: unless the person ticks it, the grant reads only. */
export function acceptedScope(requested: string[], allowWrite: boolean): string | undefined {
	if (allowWrite || !requested.includes(MCP_WRITE_SCOPE)) return undefined;
	return requested.filter((scope) => scope !== MCP_WRITE_SCOPE).join(" ");
}
