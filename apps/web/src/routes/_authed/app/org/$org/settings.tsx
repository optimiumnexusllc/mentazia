import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { isClientRole } from "@workspace/config/roles";

export const Route = createFileRoute("/_authed/app/org/$org/settings")({
	staticData: { shell: "organization" },
	beforeLoad: ({ context }) => {
		if (isClientRole(context.organization.role)) {
			throw redirect({ to: "/app/org/$org", params: { org: context.organization.slug } });
		}
	},
	component: () => <Outlet />,
});
