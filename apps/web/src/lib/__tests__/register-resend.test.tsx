import { runWithLocale } from "@workspace/i18n/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ResentNotice } from "@/routes/auth/register";

describe("resending the verification email", () => {
	it("confirms the email went out, announced to screen readers", () => {
		const html = runWithLocale("fr", () => renderToStaticMarkup(<ResentNotice email="awa@exemple.ci" />));
		expect(html).toContain('role="status"');
		expect(html).toContain("E-mail renvoyé à awa@exemple.ci");
	});
});
