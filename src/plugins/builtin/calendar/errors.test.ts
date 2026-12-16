import { describe, expect, it } from "vitest";
import { m } from "./i18n.gen.js";
import { errorText } from "./errors.ts";
import { refusal } from "../../../../tests/helpers/plugin-client/refusal.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";

describe("the text of a failed action", () => {
	useLocale("en");

	it("shows the reason of a refused action, which the server gives in the request's language", () => {
		expect(errorText(refusal(m.error_calendar_not_shared()))).toBe(
			m.error_calendar_not_shared(),
		);
		expect(errorText(refusal("A reason from the server"))).toBe(
			"A reason from the server",
		);
	});

	it("shows the generic text for any other failure, and no server text raw", () => {
		expect(errorText(new Error("ECONNRESET at 10.0.0.1"))).toBe(
			m.error_generic(),
		);
		expect(errorText(undefined)).toBe(m.error_generic());
		expect(errorText({ body: { code: "invalid-input" } })).toBe(
			m.error_generic(),
		);
		expect(errorText({ body: { code: "action-refused", message: 7 } })).toBe(
			m.error_generic(),
		);
	});
});
