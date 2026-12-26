import { createFileRoute, Link, notFound, Outlet, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { isClientRole } from "@workspace/config/roles";
import { tl } from "@workspace/i18n";
import { brandSegment, canonicalBrandHref, resolveSegment } from "@workspace/lib/app-urls";
import { type BrandTrackingState, brandTrackingState, needsPlan } from "@workspace/lib/brand-state";
import { db } from "@workspace/lib/db/db";
import type { Brand } from "@workspace/lib/db/schema";
import { brands } from "@workspace/lib/db/schema";
import { brandOverPlanLimit, getOrgBillingState } from "@workspace/lib/entitlements";
import { Alert, AlertDescription, AlertTitle } from "@workspace/ui/components/alert";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { ClientReadOnlyNotice } from "@/components/client-read-only-notice";
import { brandDetailQuery } from "@/hooks/use-brands";
import { validateBrandFilterSearch } from "@/hooks/use-list-filters";
import { useClientReadOnly } from "@/hooks/use-organizations";
import { requireAuthSession, requireBrandAccess } from "@/lib/auth/helpers";
import { organizationsQuery } from "@/lib/organizations/queries";
import { getAppName } from "@/lib/route-head";

interface BrandData {
	brand: Brand;
	trackingState: BrandTrackingState;
	organizationId: string;
}

const getBrandData = createServerFn({ method: "GET" })
	.validator(z.object({ organizationId: z.string(), brandId: z.string() }))
	.handler(async ({ data }): Promise<BrandData | null> => {
		const session = await requireAuthSession();
		const [, brand] = await Promise.all([
			requireBrandAccess(session.user.id, data.brandId),
			db.query.brands.findFirst({ where: eq(brands.id, data.brandId) }),
		]);

		if (!brand || brand.organizationId !== data.organizationId) {
			return null;
		}

		const { entitlements } = await getOrgBillingState(brand.organizationId);
		const overBrandLimit = await brandOverPlanLimit(brand.id, entitlements);

		return {
			brand,
			trackingState: brandTrackingState({ ...brand, overBrandLimit }, entitlements),
			organizationId: brand.organizationId,
		};
	});

function BrandLayoutSkeleton() {
	return (
		<>
			<div className="space-y-2">
				<Skeleton className="h-9 w-48" />
				<Skeleton className="h-5 w-80" />
			</div>
			<div className="space-y-4">
				<Skeleton className="h-10 w-full" />
				<Skeleton className="h-64 w-full rounded-lg" />
				<Skeleton className="h-64 w-full rounded-lg" />
			</div>
		</>
	);
}

export const Route = createFileRoute("/_authed/app/org/$org/brand/$brand")({
	staticData: { shell: "brand" },
	validateSearch: validateBrandFilterSearch,
	beforeLoad: async ({ params, location, context }): Promise<{ brandId: string }> => {
		let brand = resolveSegment(context.organization.brands, params.brand);
		// A brand created a moment ago can be missing from the organization list
		// the parent route resolved, so re-read it once before calling it a 404.
		if (!brand) {
			const { organizations } = await context.queryClient.fetchQuery({ ...organizationsQuery, staleTime: 0 });
			const fresh = organizations.find((organization) => organization.id === context.organization.id);
			brand = fresh ? resolveSegment(fresh.brands, params.brand) : undefined;
		}
		if (!brand) throw notFound();

		const canonical = brandSegment(brand);
		if (canonical !== params.brand) {
			throw redirect({ href: canonicalBrandHref(location, canonical), replace: true });
		}

		// The settings only change the brand, which a client may not do. The path is /app/org/<org>/brand/<brand>/settings/…
		const section = location.pathname.split("/")[6];
		if (isClientRole(context.organization.role) && section === "settings") {
			throw redirect({ to: "/app/org/$org/brand/$brand", params: { org: params.org, brand: params.brand } });
		}

		return { brandId: brand.id };
	},
	loader: async ({ context }): Promise<BrandData> => {
		// The server waits for it so its render and the browser's first one agree.
		const brandDetail = context.queryClient.prefetchQuery(brandDetailQuery(context.brandId));
		const [result] = await Promise.all([
			getBrandData({ data: { organizationId: context.organization.id, brandId: context.brandId } }),
			typeof window === "undefined" ? brandDetail : undefined,
		]);
		if (!result) throw notFound();

		if (needsPlan(result.trackingState)) {
			throw redirect({ to: "/choose-plan", search: { org: result.organizationId } });
		}

		return result;
	},
	head: ({ match, loaderData }) => {
		const appName = getAppName(match);
		const brandName = (loaderData as BrandData | undefined)?.brand?.name;
		return {
			meta: [
				{ title: brandName ? `${brandName} · ${appName}` : appName },
				{
					name: "description",
					content: brandName ? `AI visibility tracking for ${brandName}.` : "AI visibility tracking and optimization.",
				},
			],
		};
	},
	staleTime: 5 * 60 * 1000,
	pendingComponent: BrandLayoutSkeleton,
	component: BrandLayout,
});

function BrandLayout() {
	const { trackingState } = Route.useLoaderData();
	const { org } = Route.useParams();
	const readOnly = useClientReadOnly();
	return (
		<>
			{readOnly && <ClientReadOnlyNotice />}
			{trackingState === "over-limit" && (
				<Alert variant="destructive">
					<AlertTitle>{tl("Suivi en pause pour cette marque", "Tracking Paused for This Brand")}</AlertTitle>
					<AlertDescription>
						<p>
							{tl(
								"Votre offre comprend moins de marques que votre organisation n’en suit. Les marques actives les plus anciennes continuent d’être suivies ; celle-ci est en pause, ses données restent consultables. Désactivez une autre marque pour lui laisser sa place, ou passez à une offre plus grande.",
								"Your plan includes fewer brands than your organization tracks. The oldest active brands keep being tracked; this one is paused, and its data stays available. Disable another brand to give it its place, or move to a larger plan.",
							)}
						</p>
						<Link to="/app/org/$org/settings/billing" params={{ org }} className="underline underline-offset-4">
							{tl("Voir les offres", "See Plans")}
						</Link>
					</AlertDescription>
				</Alert>
			)}
			<Outlet />
		</>
	);
}
