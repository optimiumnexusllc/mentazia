/**
 * /admin layout - Admin section with access control
 *
 * Checks admin status; returns 404 if not admin, and sends an admin without a
 * confirmed second factor to the security page.
 */
import { createFileRoute, notFound, Outlet, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authed/admin")({
	staticData: { crumb: "Admin", shell: "admin" },
	beforeLoad: ({ context }) => {
		if (!context.isAdmin) throw notFound();
		// The server functions refuse too; this only takes the admin to where it can be fixed.
		if (context.adminSecurity !== "ok") throw redirect({ to: "/auth/security", search: { admin: true } });
	},
	component: () => <Outlet />,
});
