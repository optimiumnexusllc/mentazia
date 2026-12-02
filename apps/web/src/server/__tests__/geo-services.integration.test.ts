import { randomUUID } from "node:crypto";
import { db } from "@workspace/lib/db/db";
import { geoServiceDeliverables, geoServiceRequests, member, user } from "@workspace/lib/db/schema";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBrand, deleteBrand } from "@/test/integration/stats-fixtures";

const sent: { to: string; subject: string }[] = [];
vi.mock("@workspace/deployment/email", () => ({
	sendEmail: async (to: string, content: { subject: string }) => {
		sent.push({ to, subject: content.subject });
	},
}));

const {
	brandMissions,
	clientComment,
	clientMoveDeliverable,
	createAppRequest,
	createSiteRequest,
	listMissions,
	teamAddDeliverables,
	teamEditDeliverable,
	teamMission,
	teamMoveDeliverable,
	teamUpdateMission,
} = await import("@/server/geo-services");

let brandId: string;
let otherBrandId: string;
const client = { id: `u-${randomUUID()}`, name: "Awa Client", email: `client-${randomUUID()}@example.com` };
const outsider = { id: `u-${randomUUID()}`, name: "Intrus", email: `out-${randomUUID()}@example.com` };
const team = { id: `u-${randomUUID()}`, name: "Équipe", email: `team-${randomUUID()}@example.com` };

beforeAll(async () => {
	brandId = await createBrand({ name: "Banque Test", website: "https://banque.example" });
	otherBrandId = await createBrand({ name: "Autre", website: "https://autre.example" });
	await db.insert(user).values([
		{ ...client, emailVerified: true },
		{ ...outsider, emailVerified: true },
		{ ...team, emailVerified: true, role: "admin" },
	]);
	await db.insert(member).values([
		{ id: randomUUID(), organizationId: brandId, userId: client.id, role: "owner", createdAt: new Date() },
		{ id: randomUUID(), organizationId: otherBrandId, userId: outsider.id, role: "owner", createdAt: new Date() },
	]);
});

afterAll(async () => {
	await db.delete(geoServiceRequests).where(eq(geoServiceRequests.brandId, brandId));
	await db.delete(user).where(eq(user.id, client.id));
	await db.delete(user).where(eq(user.id, outsider.id));
	await db.delete(user).where(eq(user.id, team.id));
	await deleteBrand(brandId);
	await deleteBrand(otherBrandId);
});

beforeEach(() => {
	sent.length = 0;
});

describe("GEO services", () => {
	let missionId: string;
	let deliverableId: string;

	it("records a customer's request and tells the team", async () => {
		({ id: missionId } = await createAppRequest(client, brandId, {
			offer: "growth",
			interests: ["page", "press", "bogus"],
			message: "Nous voulons passer devant Ecobank.",
			contactPhone: "",
			locale: "fr",
		}));
		const mission = await teamMission(missionId);
		expect(mission).toMatchObject({
			status: "new",
			offer: "growth",
			company: "Banque Test",
			contactEmail: client.email,
		});
		expect(mission.interests).toEqual(["page", "press"]);
		expect(sent.map((mail) => mail.to)).toContain(team.email);
	});

	it("keeps internal notes and other organizations' missions from customers", async () => {
		await teamUpdateMission(team, missionId, { internalNotes: "Budget serré", status: "proposal" });
		const [seen] = await brandMissions(brandId);
		expect(seen?.internalNotes).toBe("");
		expect((await teamMission(missionId)).internalNotes).toBe("Budget serré");
		await expect(clientComment(outsider, missionId, null, "Bonjour")).rejects.toThrow("not-found");
		expect(sent.some((mail) => mail.to === client.email && /proposition/i.test(mail.subject))).toBe(true);
	});

	it("refuses an impossible mission status", async () => {
		await expect(teamUpdateMission(team, missionId, { status: "completed" })).rejects.toThrow("transition");
		await teamUpdateMission(team, missionId, { status: "active" });
	});

	it("needs a draft before review, and the customer's approval before publishing", async () => {
		await teamAddDeliverables(team, missionId, [
			{
				kind: "page",
				title: "Page compte entreprise",
				target: "Quelle banque ?",
				brief: "",
				dueAt: null,
				origin: "suggested",
			},
			{ kind: "nope", title: "Ignoré", target: "", brief: "", dueAt: null, origin: "manual" },
		]);
		const mission = await teamMission(missionId);
		expect(mission.deliverables).toHaveLength(1);
		deliverableId = mission.deliverables[0]?.id ?? "";

		await teamMoveDeliverable(team, deliverableId, "in_progress", {});
		await expect(teamMoveDeliverable(team, deliverableId, "client_review", {})).rejects.toThrow("draft-required");
		await teamEditDeliverable(deliverableId, { draft: "# Ouvrir un compte entreprise\nTexte…" });
		await teamMoveDeliverable(team, deliverableId, "client_review", { comment: "Voici la version 1" });
		expect(sent.some((mail) => mail.to === client.email && mail.subject.startsWith("À valider"))).toBe(true);
		await expect(
			teamMoveDeliverable(team, deliverableId, "published", { publishedUrl: "https://x.example" }),
		).rejects.toThrow("transition");
	});

	it("lets the customer ask for changes with a reason, then approve", async () => {
		await expect(clientMoveDeliverable(client, deliverableId, "changes_requested", " ")).rejects.toThrow(
			"comment-required",
		);
		await expect(clientMoveDeliverable(outsider, deliverableId, "approved", "")).rejects.toThrow("not-found");
		await clientMoveDeliverable(client, deliverableId, "changes_requested", "Ajoutez les frais.");
		await teamMoveDeliverable(team, deliverableId, "client_review", {});
		sent.length = 0;
		await clientMoveDeliverable(client, deliverableId, "approved", "");
		expect(sent.map((mail) => mail.to)).toContain(team.email);
		// A second click on a stale page changes nothing.
		await expect(clientMoveDeliverable(client, deliverableId, "approved", "")).rejects.toThrow("transition");
		const [row] = await db.select().from(geoServiceDeliverables).where(eq(geoServiceDeliverables.id, deliverableId));
		expect(row?.approvedBy).toContain(client.email);
	});

	it("locks the approved text and publishes with its address", async () => {
		await expect(teamEditDeliverable(deliverableId, { draft: "Autre texte" })).rejects.toThrow("locked");
		await expect(teamMoveDeliverable(team, deliverableId, "published", { publishedUrl: "ftp://x" })).rejects.toThrow(
			"url-required",
		);
		await teamMoveDeliverable(team, deliverableId, "published", {
			publishedUrl: "https://banque.example/compte-entreprise",
		});
		const mission = await teamMission(missionId);
		expect(mission.deliverables[0]).toMatchObject({
			status: "published",
			publishedUrl: "https://banque.example/compte-entreprise",
		});
		const kinds = mission.events.map((event) => `${event.side}:${event.kind}:${event.body}`);
		expect(kinds).toContain("client:comment:Ajoutez les frais.");
		expect(kinds).toContain("client:status:approved");
		expect(kinds).toContain("team:status:published");
	});

	it("lists missions with their progress for the team", async () => {
		const items = await listMissions("active");
		const item = items.find((row) => row.id === missionId);
		expect(item).toMatchObject({ deliverables: 1, published: 1, awaitingClient: 0, brandName: "Banque Test" });
	});

	it("records a quote from the public site and acknowledges it", async () => {
		const email = `prospect-${randomUUID()}@example.com`;
		const { id } = await createSiteRequest({
			offer: "enterprise",
			contactName: "Koffi",
			contactEmail: email,
			contactPhone: "",
			company: "Assurances CI",
			website: "https://assur.example",
			country: "Côte d’Ivoire",
			interests: ["listing"],
			message: "",
			locale: "fr",
		});
		expect((await teamMission(id)).source).toBe("site");
		expect(sent.map((mail) => mail.to)).toEqual(expect.arrayContaining([email, team.email]));
		await db.delete(geoServiceRequests).where(eq(geoServiceRequests.id, id));
	});
});
