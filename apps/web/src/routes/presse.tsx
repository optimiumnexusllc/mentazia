import { createFileRoute } from "@tanstack/react-router";
import { pressHead } from "@/marketing/brand/press-head";
import { PressPage } from "@/marketing/brand/press-page";
import { getBrandSettingsFn } from "@/marketing/brand/settings-fn";

export const Route = createFileRoute("/presse")({
	loader: () => getBrandSettingsFn(),
	head: () => pressHead(),
	component: function Page() {
		return <PressPage settings={Route.useLoaderData()} />;
	},
});
