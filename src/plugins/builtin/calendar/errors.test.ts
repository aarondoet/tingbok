import { describe, expect, it } from "vitest";
import { m } from "./i18n.gen.js";
import { errorText } from "./errors.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";

describe("the text of a failed action", () => {
	useLocale("en");

	it("shows the message of each known server code", () => {
		expect(errorText(new Error("sign-in-required"))).toBe(
			m.error_sign_in_required(),
		);
		expect(errorText(new Error("account-unreachable"))).toBe(
			m.error_account_unreachable(),
		);
		expect(errorText(new Error("account-address-refused"))).toBe(
			m.error_account_address_refused(),
		);
		expect(errorText(new Error("password-required"))).toBe(
			m.error_password_required(),
		);
		expect(errorText(new Error("calendar-not-found"))).toBe(
			m.error_calendar_not_found(),
		);
		expect(errorText(new Error("default-needs-push"))).toBe(
			m.error_default_needs_push(),
		);
		expect(errorText(new Error("source-kind-unknown"))).toBe(
			m.error_source_kind_unknown(),
		);
		expect(errorText(new Error("account-not-found"))).toBe(
			m.error_account_not_found(),
		);
		expect(errorText(new Error("calendar-not-shared"))).toBe(
			m.error_calendar_not_shared(),
		);
		expect(errorText(new Error("block-invalid"))).toBe(m.error_block_invalid());
		expect(errorText(new Error("protocol-not-found"))).toBe(
			m.error_protocol_not_found(),
		);
		expect(errorText(new Error("forbidden"))).toBe(m.error_forbidden());
	});

	it("never shows the text of a code it does not know", () => {
		expect(errorText(new Error("ECONNRESET at 10.0.0.1"))).toBe(
			m.error_generic(),
		);
		expect(errorText("sign-in-required")).toBe(m.error_generic());
	});
});
