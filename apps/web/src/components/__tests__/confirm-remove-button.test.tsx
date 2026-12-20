import { runWithLocale } from "@workspace/i18n/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConfirmRemoveButton } from "../team/confirm-remove-button";

describe("removing a team member", () => {
	it("offers a removal named after the member and removes no one by itself", () => {
		const onConfirm = vi.fn();
		const html = runWithLocale("fr", () =>
			renderToStaticMarkup(<ConfirmRemoveButton who="Awa Koné" onConfirm={onConfirm} />),
		);
		expect(html).toContain('aria-label="Retirer Awa Koné"');
		expect(html).not.toContain("Confirmer");
		expect(onConfirm).not.toHaveBeenCalled();
	});
});
