import { describe, expect, it } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { OutboundTargetError } from "#lib/server/http/outbound-target.ts";
import { WebhookEndpointError } from "#lib/server/webhooks/endpoints.ts";
import { formRefusalOf, refusalMessages } from "./webhooks.refusals.ts";

useLocale("en");

describe("the refusal messages of the endpoint forms", () => {
	it.each(Object.keys(refusalMessages) as (keyof typeof refusalMessages)[])(
		"has a message for %s",
		(problem) => {
			expect(refusalMessages[problem]().length).toBeGreaterThan(0);
		},
	);
});

describe("the form field of a refusal", () => {
	it("shows a target refusal next to the URL", () => {
		expect(formRefusalOf(new OutboundTargetError("not-https"))).toEqual({
			field: "url",
			message: refusalMessages["not-https"](),
		});
	});

	it("shows an event refusal next to the events", () => {
		expect(formRefusalOf(new WebhookEndpointError("no-events"))).toEqual({
			field: "events",
			message: refusalMessages["no-events"](),
		});
		expect(
			formRefusalOf(new WebhookEndpointError("unknown-event"))?.field,
		).toBe("events");
	});

	it("is none for a missing endpoint and for any other error", () => {
		expect(
			formRefusalOf(new WebhookEndpointError("not-found")),
		).toBeUndefined();
		expect(formRefusalOf(new Error("the database is down"))).toBeUndefined();
	});
});
