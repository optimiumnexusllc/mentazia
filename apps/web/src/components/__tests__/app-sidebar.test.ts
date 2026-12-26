import type { Brand } from "@workspace/lib/db/schema";
import { describe, expect, it } from "vitest";
import type { OrganizationSummary } from "@/lib/organizations/types";
import { brandGroups } from "../app-sidebar";

const brand = { id: "kora", slug: "kora", name: "Kora", onboarded: true } as Brand;
const organizationAs = (role: string): OrganizationSummary => ({
	id: "org",
	slug: "agency",
	name: "Agency",
	brands: [],
	brandCreation: { kind: "allowed" },
	role,
});
const labels = (role: string) => brandGroups(organizationAs(role), brand).map((group) => group.label);

describe("a brand's sidebar", () => {
	it("offers the brand settings to the agency's team", () => {
		expect(labels("member")).toContain("Paramètres");
	});

	it("leaves the settings out for a read-only client, who keeps the results", () => {
		expect(labels("client")).not.toContain("Paramètres");
		expect(labels("client")).toContain("Mesurer");
	});
});
