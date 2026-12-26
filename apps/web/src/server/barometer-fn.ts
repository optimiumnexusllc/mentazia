/** The public AI-visibility barometer: panels set by the instance's administrators, figures read by anyone. */

import { createServerFn } from "@tanstack/react-start";
import { isMarketLanguage, marketFor } from "@workspace/lib/markets";
import type { BarometerSnapshot } from "@workspace/lib/proof/barometer";
import { barometerEnabled, barometerTargets, monthlyBudget } from "@workspace/lib/proof/barometer/run";
import {
	deletePanel,
	latestSnapshots,
	listPanels,
	MAX_PANEL_BRANDS,
	MAX_PANEL_PROMPTS,
	type PublicBarometer,
	publicBarometers,
	savePanel,
} from "@workspace/lib/proof/barometer/store";
import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/auth/helpers";
import { getBoss } from "@/lib/boss-client";

async function requireAdmin() {
	return requirePlatformAdmin();
}

/** Published editions stay readable once the runs are switched off; `enabled` says whether new ones are coming. */
export const getPublicBarometerFn = createServerFn({ method: "GET" }).handler(
	async (): Promise<{ enabled: boolean; panels: PublicBarometer[] }> => ({
		enabled: barometerEnabled(),
		panels: await publicBarometers(),
	}),
);

export interface AdminBarometerView {
	enabled: boolean;
	budget: number;
	targets: string[];
	panels: Array<
		Awaited<ReturnType<typeof listPanels>>[number] & { latest: { month: string; data: BarometerSnapshot } | null }
	>;
}

export const getBarometerAdminFn = createServerFn({ method: "GET" }).handler(async (): Promise<AdminBarometerView> => {
	await requireAdmin();
	const [panels, snapshots] = await Promise.all([listPanels(), latestSnapshots()]);
	return {
		enabled: barometerEnabled(),
		budget: monthlyBudget(),
		targets: barometerTargets().map((target) => `${target.model} (${target.provider})`),
		panels: panels.map((panel) => {
			const latest = snapshots.find((snapshot) => snapshot.panelId === panel.id);
			return { ...panel, latest: latest ? { month: latest.month, data: latest.data as BarometerSnapshot } : null };
		}),
	};
});

const panelInput = z.object({
	id: z.string().uuid().optional(),
	slug: z.string().regex(/^[a-z0-9-]{3,60}$/),
	sectorFr: z.string().trim().min(2).max(80),
	sectorEn: z.string().trim().min(2).max(80),
	country: z
		.string()
		.length(2)
		.transform((value) => value.toUpperCase())
		.refine((value) => marketFor(value) !== undefined, "Unknown country"),
	language: z.string().refine((value) => isMarketLanguage(value), "Unknown language"),
	prompts: z.array(z.string().trim().min(5).max(300)).min(1).max(MAX_PANEL_PROMPTS),
	brands: z
		.array(
			z.object({ name: z.string().trim().min(2).max(60), aliases: z.array(z.string().trim().min(2).max(60)).max(5) }),
		)
		.min(2)
		.max(MAX_PANEL_BRANDS),
	enabled: z.boolean(),
});

export const saveBarometerPanelFn = createServerFn({ method: "POST" })
	.validator(panelInput)
	.handler(async ({ data }) => {
		await requireAdmin();
		const { id, ...panel } = data;
		return { id: await savePanel(panel, id) };
	});

export const deleteBarometerPanelFn = createServerFn({ method: "POST" })
	.validator(z.object({ id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireAdmin();
		await deletePanel(data.id);
		return { ok: true };
	});

export const runBarometerPanelFn = createServerFn({ method: "POST" })
	.validator(z.object({ id: z.string().uuid() }))
	.handler(async ({ data }) => {
		await requireAdmin();
		if (!barometerEnabled()) return { ok: false as const, reason: "disabled" };
		const boss = await getBoss();
		await boss.send("barometer", { source: "manual", panelId: data.id });
		return { ok: true as const };
	});
