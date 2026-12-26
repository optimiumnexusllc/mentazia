/**
 * The reference reads the instance's own spec, so a self-hosted or whitelabel
 * deployment documents itself instead of pointing at somebody else's site.
 */
import { createFileRoute } from "@tanstack/react-router";
import { DEFAULT_APP_NAME } from "@workspace/config/constants";
import { Card } from "@workspace/ui/components/card";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { lazy, Suspense, useEffect, useState } from "react";
import { CopyField } from "@/components/copy-button";
import { DemoModeAlert } from "@/components/demo-mode-alert";
import { useAppOrigin } from "@/hooks/use-app-origin";
import { useBranding } from "@/hooks/use-deployment-features";
import { pageHead } from "@/lib/route-head";

const OPENAPI_PATH = "/api/v1/openapi.json";

const ApiReference = lazy(() => import("@/components/api-reference"));

export const Route = createFileRoute("/_authed/app/org/$org/settings/api")({
	staticData: { crumb: "Documentation API" },
	head: pageHead({ description: "Parcourez l’API REST de cette plateforme." }),
	component: ApiSettingsPage,
});

function ApiSettingsPage() {
	const appName = useBranding()?.name || DEFAULT_APP_NAME;
	const origin = useAppOrigin();
	const baseUrl = `${origin}/api/v1`;

	return (
		<div className="space-y-6">
			<header className="space-y-1">
				<h1 className="text-3xl font-bold">Documentation API</h1>
				<p className="max-w-2xl text-muted-foreground">Interface programmatique pour {appName}.</p>
			</header>

			<DemoModeAlert>L’accès API est désactivé en mode démo.</DemoModeAlert>

			<div className="max-w-xl space-y-2">
				<span className="text-sm font-medium">URL de base</span>
				<CopyField value={baseUrl} label="URL de base" />
			</div>

			<Card className="overflow-hidden p-0">
				<ApiReferenceEmbed />
			</Card>
		</div>
	);
}

/** Scalar mounts a Vue app against a real element, so it is client-only. */
function ApiReferenceEmbed() {
	const [darkMode, setDarkMode] = useState<boolean | null>(null);

	useEffect(() => {
		setDarkMode(document.documentElement.classList.contains("dark"));
	}, []);

	if (darkMode === null) return <ReferenceSkeleton />;

	return (
		<Suspense fallback={<ReferenceSkeleton />}>
			<ApiReference url={OPENAPI_PATH} darkMode={darkMode} />
		</Suspense>
	);
}

function ReferenceSkeleton() {
	return (
		<div className="space-y-4 p-6">
			<Skeleton className="h-8 w-64" />
			<Skeleton className="h-4 w-full max-w-xl" />
			<Skeleton className="h-4 w-full max-w-md" />
			<Skeleton className="h-64 w-full" />
		</div>
	);
}
