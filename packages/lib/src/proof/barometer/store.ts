import { desc, eq } from "drizzle-orm";
import { db } from "../../db/db";
import { barometerPanels, barometerSnapshots } from "../../db/schema-proof";
import type { BarometerSnapshot, PanelBrand } from "./compute";

export const MAX_PANEL_PROMPTS = 30;
export const MAX_PANEL_BRANDS = 30;

export interface PanelInput {
	slug: string;
	sectorFr: string;
	sectorEn: string;
	country: string;
	language: string;
	prompts: string[];
	brands: PanelBrand[];
	enabled: boolean;
}

export async function listPanels() {
	return db.select().from(barometerPanels).orderBy(barometerPanels.country, barometerPanels.sectorFr);
}

export async function savePanel(input: PanelInput, id?: string): Promise<string> {
	const values = {
		...input,
		prompts: input.prompts.slice(0, MAX_PANEL_PROMPTS),
		brands: input.brands.slice(0, MAX_PANEL_BRANDS),
	};
	if (id) {
		await db.update(barometerPanels).set(values).where(eq(barometerPanels.id, id));
		return id;
	}
	const [row] = await db.insert(barometerPanels).values(values).returning({ id: barometerPanels.id });
	if (!row) throw new Error("panel not saved");
	return row.id;
}

export async function deletePanel(id: string): Promise<void> {
	await db.delete(barometerPanels).where(eq(barometerPanels.id, id));
}

export interface PublicBarometer {
	slug: string;
	snapshot: BarometerSnapshot;
	history: Array<{ month: string; answers: number; leaders: Array<{ name: string; visibility: number }> }>;
}

/** The latest sufficient month of each enabled panel, with the months before it. */
export async function publicBarometers(slug?: string): Promise<PublicBarometer[]> {
	const rows = await db
		.select({
			slug: barometerPanels.slug,
			panelId: barometerPanels.id,
			month: barometerSnapshots.month,
			data: barometerSnapshots.data,
		})
		.from(barometerSnapshots)
		.innerJoin(barometerPanels, eq(barometerPanels.id, barometerSnapshots.panelId))
		.where(eq(barometerPanels.enabled, true))
		.orderBy(desc(barometerSnapshots.month))
		.limit(500);
	const byPanel = new Map<string, { slug: string; snapshots: BarometerSnapshot[] }>();
	for (const row of rows) {
		const snapshot = row.data as BarometerSnapshot;
		if (!snapshot.sufficient || (slug && row.slug !== slug)) continue;
		const entry = byPanel.get(row.panelId) ?? { slug: row.slug, snapshots: [] };
		entry.snapshots.push(snapshot);
		byPanel.set(row.panelId, entry);
	}
	return [...byPanel.values()].flatMap(({ slug: panelSlug, snapshots }) => {
		const [latest] = snapshots;
		if (!latest) return [];
		return [
			{
				slug: panelSlug,
				snapshot: latest,
				history: snapshots.slice(0, 12).map((snapshot) => ({
					month: snapshot.month,
					answers: snapshot.answers,
					leaders: snapshot.brands.slice(0, 5).map((brand) => ({ name: brand.name, visibility: brand.visibility })),
				})),
			},
		];
	});
}

export async function latestSnapshots() {
	return db
		.select({ panelId: barometerSnapshots.panelId, month: barometerSnapshots.month, data: barometerSnapshots.data })
		.from(barometerSnapshots)
		.orderBy(desc(barometerSnapshots.month))
		.limit(200);
}
