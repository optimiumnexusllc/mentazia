import { createHash, createHmac, randomUUID } from "node:crypto";
import type { HopRequest, HopResponse } from "@workspace/lib/apply";
import { db } from "@workspace/lib/db/db";
import { member, user } from "@workspace/lib/db/schema";
import { applyEvents, brandHostedFiles } from "@workspace/lib/db/schema-apply";
import { geoKitAssets } from "@workspace/lib/db/schema-kit";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.stubEnv("BETTER_AUTH_SECRET", "integration-secret-for-sealing-0123456789");

const { createBrand, deleteBrand } = await import("@/test/integration/stats-fixtures");
const ownership = await import("@workspace/lib/search-engines/site-ownership");
const apply = await import("@workspace/lib/apply");

const SITE = "https://www.acme.example";
const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const HTTP_UNAUTHORIZED = 401;

/**
 * A WordPress site with the extension: checks Mentazia's signature exactly as
 * class-apply.php does, keeps what each change replaced, and signs its answers.
 */
function fakeWordPress(getSecret: () => string) {
	const state = {
		title: "Ancien titre",
		changes: new Map<string, { before: string }>(),
		enabled: true,
		publish: false,
		requests: [] as { url: string; payload: Record<string, unknown> }[],
	};
	const seen = new Set<string>();
	const reply = (nonce: string, status: number, data: Record<string, unknown>): HopResponse => {
		const body = JSON.stringify(data);
		const sha = createHash("sha256").update(body).digest("hex");
		const signature = createHmac("sha256", getSecret()).update(`v1-response\n${nonce}\n${sha}`).digest("hex");
		return { status, body, headers: new Headers({ "x-mentazia-signature": signature }) };
	};
	const routes: Record<string, (payload: Record<string, unknown>) => [number, Record<string, unknown>]> = {
		status: () => [
			HTTP_OK,
			{
				ok: true,
				version: "1.3.0",
				home_url: `${SITE}/`,
				apply_enabled: state.enabled,
				publish_allowed: state.publish,
				yoast: true,
				rank_math: false,
				woocommerce: false,
				changes: [...state.changes.keys()],
			},
		],
		apply: (payload) => {
			if (!state.enabled) return [HTTP_FORBIDDEN, { ok: false, code: "mentazia_disabled" }];
			const data = payload.data as { title: string };
			const id = String(payload.change_id);
			const line = { label: "Title", before: state.title, after: data.title };
			if (!payload.dry_run) {
				state.changes.set(id, { before: state.title });
				state.title = data.title;
			}
			return [HTTP_OK, { ok: true, change_id: id, status: "live", changes: [line] }];
		},
		revert: (payload) => {
			const change = state.changes.get(String(payload.change_id));
			if (!change) return [HTTP_OK, { ok: false, code: "mentazia_unknown" }];
			const line = { label: "Title", before: state.title, after: change.before };
			state.title = change.before;
			state.changes.delete(String(payload.change_id));
			return [HTTP_OK, { ok: true, changes: [line] }];
		},
	};
	const send = async (url: URL, init: HopRequest): Promise<HopResponse> => {
		const route = url.pathname.split("/").pop() ?? "";
		const body = init.body ?? "";
		const nonce = init.headers["x-mentazia-nonce"] ?? "";
		const timestamp = init.headers["x-mentazia-timestamp"] ?? "";
		const sha = createHash("sha256").update(body).digest("hex");
		const expected = createHmac("sha256", getSecret())
			.update(`v1\n${timestamp}\n${nonce}\nPOST\n/mentazia-geo/v1/${route}\n${sha}`)
			.digest("hex");
		if (expected !== init.headers["x-mentazia-signature"] || seen.has(nonce)) {
			return { status: HTTP_UNAUTHORIZED, body: '{"ok":false,"code":"mentazia_signature"}', headers: new Headers() };
		}
		seen.add(nonce);
		const payload = JSON.parse(body) as Record<string, unknown>;
		state.requests.push({ url: url.toString(), payload });
		const [status, data] = (routes[route] ?? routes.status)(payload);
		return reply(nonce, status, data);
	};
	return { state, send };
}

let brandId: string;
let unverifiedBrand: string;
let admin: string;
let viewer: string;
let secret = "";
const wp = fakeWordPress(() => secret);
const deps = { wordpress: { send: wp.send } };

async function addMember(organizationId: string, role: string): Promise<string> {
	const id = `user-${randomUUID()}`;
	await db.insert(user).values({ id, name: id, email: `${id}@example.test` });
	await db.insert(member).values({ id: `m-${id}`, organizationId, userId: id, role, createdAt: new Date() });
	return id;
}

async function addAsset(brand: string, kind: string, payload: Record<string, unknown>): Promise<string> {
	const [row] = await db
		.insert(geoKitAssets)
		.values({ brandId: brand, recommendationKey: `rec-${kind}`, kind: kind as never, title: `Asset ${kind}`, payload })
		.returning({ id: geoKitAssets.id });
	if (!row) throw new Error("asset");
	return row.id;
}

async function assetRow(id: string) {
	const [row] = await db.select().from(geoKitAssets).where(eq(geoKitAssets.id, id));
	return row;
}

beforeAll(async () => {
	brandId = await createBrand({ name: "Acme", website: SITE });
	unverifiedBrand = await createBrand({ name: "Other", website: "https://other.example" });
	admin = await addMember(brandId, "admin");
	viewer = await addMember(brandId, "member");
	const { token } = await ownership.siteVerification(brandId);
	await ownership.verifySite(brandId, {
		resolveTxt: async () => [[`mentazia-site-verification=${token}`]],
		fetchPage: async () => null,
	});
});

afterAll(async () => {
	await db.delete(applyEvents).where(inArray(applyEvents.brandId, [brandId, unverifiedBrand]));
	await db.delete(brandHostedFiles).where(inArray(brandHostedFiles.brandId, [brandId, unverifiedBrand]));
	await db.delete(geoKitAssets).where(inArray(geoKitAssets.brandId, [brandId, unverifiedBrand]));
	await Promise.all([brandId, unverifiedBrand].map(deleteBrand));
	await db.delete(user).where(inArray(user.id, [admin, viewer]));
	vi.unstubAllEnvs();
});

describe("WordPress channel", () => {
	it("pairs, then learns what the site can do", async () => {
		const { code } = await apply.createPairing(brandId, admin);
		secret = code.slice(apply.PAIRING_PREFIX.length);
		expect((await apply.channelFor(brandId)).wordpress.state).toBe("pending");
		const status = await apply.refreshWordPress(brandId, deps.wordpress);
		expect(status.capabilities).toMatchObject({ pluginVersion: "1.3.0", yoast: true, applyEnabled: true });
		const channels = await apply.channelFor(brandId);
		expect(channels.wordpress.state).toBe("connected");
		expect(channels.wordpress.codeHint).not.toContain(secret);
	});

	it("previews, applies once, logs, and undoes", async () => {
		const id = await addAsset(brandId, "meta", { url: `${SITE}/tarifs`, title: "Tarifs 2027" });
		const preview = await apply.previewAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps);
		expect(preview.channel).toBe("wordpress");
		expect(preview.changes).toEqual([{ label: "Title", before: "Ancien titre", after: "Tarifs 2027" }]);
		expect(wp.state.title).toBe("Ancien titre");

		const first = await apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps);
		expect(first).toMatchObject({ outcome: "applied", channel: "wordpress", liveStatus: "live" });
		expect(wp.state.title).toBe("Tarifs 2027");
		expect(await assetRow(id)).toMatchObject({ status: "applied", appliedVia: "wordpress" });

		const sent = wp.state.requests.length;
		const again = await apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps);
		expect(again.outcome).toBe("unchanged");
		expect(wp.state.requests.length).toBe(sent);

		await apply.revertAsset(brandId, id, { actorUserId: admin }, deps);
		expect(wp.state.title).toBe("Ancien titre");
		expect(await assetRow(id)).toMatchObject({ status: "reverted", revertData: null });

		const history = await apply.applyHistory(brandId, { assetId: id });
		expect(history.map((event) => [event.action, event.outcome])).toEqual([
			["revert", "ok"],
			["apply", "unchanged"],
			["apply", "ok"],
		]);
		expect(history[2]).toMatchObject({ actorUserId: admin, channel: "wordpress" });
		expect(history[2]?.after).toEqual([{ label: "Title", before: "Ancien titre", after: "Tarifs 2027" }]);
	});

	it("marks as undone what the site admin undid in WordPress", async () => {
		const id = await addAsset(brandId, "meta", { url: `${SITE}/contact`, title: "Contact" });
		await apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps);
		wp.state.changes.delete(id);
		await apply.refreshWordPress(brandId, deps.wordpress);
		expect((await assetRow(id))?.status).toBe("reverted");
	});

	it("says so when the site turned changes off, and records the failure", async () => {
		const id = await addAsset(brandId, "meta", { url: `${SITE}/a-propos`, title: "À propos" });
		wp.state.enabled = false;
		await expect(apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps)).rejects.toMatchObject({
			code: "wp-disabled",
		});
		wp.state.enabled = true;
		expect(await assetRow(id)).toMatchObject({ status: "failed" });
	});

	it("refuses publishing without explicit consent", async () => {
		const id = await addAsset(brandId, "faq", {
			url: `${SITE}/tarifs`,
			items: [{ question: "Livrez-vous ?", answer: "Oui, partout." }],
		});
		await expect(apply.applyAsset(brandId, id, { mode: "publish", actorUserId: admin }, deps)).rejects.toMatchObject({
			code: "consent-required",
		});
		await expect(
			apply.applyAsset(brandId, id, { mode: "publish", actorUserId: admin, confirmPublish: true }, deps),
		).rejects.toMatchObject({ code: "publish-not-allowed" });
	});
});

describe("who may apply, and where", () => {
	it("refuses a member who is not an admin", async () => {
		const id = await addAsset(brandId, "meta", { url: `${SITE}/`, title: "Accueil" });
		await expect(apply.applyAsset(brandId, id, { mode: "draft", actorUserId: viewer }, deps)).rejects.toMatchObject({
			code: "forbidden",
		});
		await expect(apply.previewAsset(brandId, id, { mode: "draft", actorUserId: viewer }, deps)).rejects.toMatchObject({
			code: "forbidden",
		});
	});

	it("never calls an unverified site", async () => {
		const outsider = await addMember(unverifiedBrand, "owner");
		await apply.createPairing(unverifiedBrand, outsider);
		const sent = wp.state.requests.length;
		await expect(apply.refreshWordPress(unverifiedBrand, deps.wordpress)).rejects.toMatchObject({ code: "unverified" });
		const id = await addAsset(unverifiedBrand, "meta", { url: "https://other.example/", title: "x" });
		await expect(
			apply.applyAsset(unverifiedBrand, id, { mode: "draft", actorUserId: outsider, channel: "wordpress" }, deps),
		).rejects.toMatchObject({ code: "unverified" });
		expect(wp.state.requests.length).toBe(sent);
		await db.delete(user).where(eq(user.id, outsider));
	});

	it("refuses an asset about another domain", async () => {
		const id = await addAsset(brandId, "meta", { url: "https://evil.example/", title: "x" });
		await expect(apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps)).rejects.toMatchObject({
			code: "domain-mismatch",
		});
	});

	it("does not apply an asset of another brand", async () => {
		const id = await addAsset(unverifiedBrand, "llms-txt", { content: "# Other" });
		await expect(apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin }, deps)).rejects.toMatchObject({
			code: "not-found",
		});
	});
});

describe("hosted channel", () => {
	it("serves llms.txt at a stable address, and restores the previous file on undo", async () => {
		const first = await addAsset(brandId, "llms-txt", { content: "# Acme v1" });
		const second = await addAsset(brandId, "llms-txt", { content: "# Acme v2" });
		const channels = await apply.channelFor(brandId);
		const token = new URL(channels.hosted.llmsUrl).pathname.split("/")[3] ?? "";
		await apply.applyAsset(brandId, first, { mode: "draft", actorUserId: admin, channel: "hosted" }, deps);
		await apply.applyAsset(brandId, second, { mode: "draft", actorUserId: admin, channel: "hosted" }, deps);
		expect((await apply.serveHosted(token, "llms.txt"))?.body).toBe("# Acme v2");
		await apply.revertAsset(brandId, second, { actorUserId: admin }, deps);
		expect((await apply.serveHosted(token, "llms.txt"))?.body).toBe("# Acme v1");
		expect(await apply.serveHosted("not-a-token", "llms.txt")).toBeNull();
	});

	it("undoes llms.txt versions in any order without losing the newer one or the original", async () => {
		const token = new URL((await apply.channelFor(brandId)).hosted.llmsUrl).pathname.split("/")[3] ?? "";
		const before = (await apply.serveHosted(token, "llms.txt"))?.body ?? null;
		const older = await addAsset(brandId, "llms-txt", { content: "# Acme older" });
		const newer = await addAsset(brandId, "llms-txt", { content: "# Acme newer" });
		const options = { mode: "draft" as const, actorUserId: admin, channel: "hosted" as const };
		await apply.applyAsset(brandId, older, options, deps);
		await apply.applyAsset(brandId, newer, options, deps);
		await apply.revertAsset(brandId, older, { actorUserId: admin }, deps);
		expect((await apply.serveHosted(token, "llms.txt"))?.body).toBe("# Acme newer");
		await apply.revertAsset(brandId, newer, { actorUserId: admin }, deps);
		expect((await apply.serveHosted(token, "llms.txt"))?.body ?? null).toBe(before);
	});

	it("puts JSON-LD in the one-line script and checks the snippet on the page", async () => {
		const id = await addAsset(brandId, "jsonld", { scope: "site", json: { "@type": "Organization", name: "Acme" } });
		await apply.applyAsset(brandId, id, { mode: "draft", actorUserId: admin, channel: "hosted" }, deps);
		const channels = await apply.channelFor(brandId);
		const token = new URL(channels.hosted.llmsUrl).pathname.split("/")[3] ?? "";
		expect((await apply.serveHosted(token, "schema.js"))?.body).toContain('"name":"Acme"');
		const verification = await apply.verifyApplied(
			brandId,
			id,
			{ actorUserId: admin },
			{
				verify: { fetchPage: async (url) => ({ url: url.toString(), status: HTTP_OK, body: channels.hosted.snippet }) },
			},
		);
		expect(verification.status).toBe("ok");
		const [event] = await apply.applyHistory(brandId, { assetId: id, limit: 1 });
		expect(event?.action).toBe("verify");
	});
});
