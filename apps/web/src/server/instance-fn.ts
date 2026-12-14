/**
 * /admin/instance: the server's own state for the instance's administrators. Host facts (containers, disks,
 * certificates, backups) come from the files the host's monitoring writes; database facts are read live.
 */

import { createServerFn } from "@tanstack/react-start";
import { isAdmin, requireAuthSession } from "@/lib/auth/helpers";
import { type InstanceStatusView, loadInstanceStatus } from "@/server/instance-files";

export type { InstanceStatusView } from "@/server/instance-files";

export const getInstanceStatusFn = createServerFn({ method: "GET" }).handler(async (): Promise<InstanceStatusView> => {
	const session = await requireAuthSession();
	if (!isAdmin(session)) throw new Error("Unauthorized: Admin access required");
	return loadInstanceStatus();
});
