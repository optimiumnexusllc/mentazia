import { createFileRoute, redirect } from "@tanstack/react-router";
import { isClientRole } from "@workspace/config/roles";
import { tl } from "@workspace/i18n";
import { brandLinkParams } from "@workspace/lib/app-urls";
import BrandOnboarding from "@/components/brand-onboarding";
import { needsSetup } from "@/lib/organizations/tree";
import type { OrganizationSummary } from "@/lib/organizations/types";
import { getOnboardingPlatformStateFn, type OnboardingPlatformState } from "@/server/platform-picks";

export const Route = createFileRoute("/_authed/app/org/$org/")({
	beforeLoad: ({ context }) => {
		const { organization } = context;
		if (isClientRole(organization.role)) {
			const [first] = organization.brands;
			if (first) throw redirect({ to: "/app/org/$org/brand/$brand", params: brandLinkParams(organization, first) });
			return;
		}
		if (!needsSetup(context.organization)) {
			throw redirect({ to: "/app/org/$org/settings", params: { org: context.organization.slug } });
		}
	},
	loader: async ({
		context,
	}): Promise<{ organization: OrganizationSummary; onboardingPlatformState: OnboardingPlatformState }> => {
		if (isClientRole(context.organization.role)) {
			return { organization: context.organization, onboardingPlatformState: null };
		}
		return {
			organization: context.organization,
			onboardingPlatformState: await getOnboardingPlatformStateFn({
				data: { organizationId: context.organization.id },
			}),
		};
	},
	component: OrganizationOnboardingPage,
});

function OrganizationOnboardingPage() {
	const { organization, onboardingPlatformState } = Route.useLoaderData();
	if (isClientRole(organization.role)) {
		return (
			<div className="mx-auto max-w-xl py-16 text-center">
				<h1 className="text-2xl font-semibold">{tl("Aucune marque partagée", "No Brand Shared Yet")}</h1>
				<p className="mt-3 text-muted-foreground">
					{tl(
						"Votre accès est limité aux marques que l’agence vous a ouvertes. Demandez-lui de vous en ouvrir une.",
						"Your access covers only the brands the agency opened for you. Ask them to open one.",
					)}
				</p>
			</div>
		);
	}

	return (
		<BrandOnboarding
			organizationSlug={organization.slug}
			brandId={organization.id}
			brandName={organization.name}
			platformState={onboardingPlatformState}
		/>
	);
}
