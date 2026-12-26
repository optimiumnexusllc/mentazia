import { runWithLocale } from "@workspace/i18n/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LeadNotice } from "../tools/lead-notice";

describe("the notice under the free tools' forms", () => {
	it("links to the privacy policy in the page's language", () => {
		expect(runWithLocale("en", () => renderToStaticMarkup(<LeadNotice />))).toContain(
			'href="https://app.mentazia.com/legal/privacy?lang=en"',
		);
		expect(runWithLocale("fr", () => renderToStaticMarkup(<LeadNotice />))).toContain(
			'href="https://app.mentazia.com/legal/privacy"',
		);
	});
});
