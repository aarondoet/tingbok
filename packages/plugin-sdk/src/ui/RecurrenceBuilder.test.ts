import { render } from "svelte/server";
import { expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import Example from "./RecurrenceBuilder.example.svelte";

useLocale("en");

it("renders the fields as named form controls, with the first occurrences, without JavaScript", () => {
	const html = render(Example).body.replaceAll(/<!--.*?-->/g, "");
	for (const field of [
		'name="recurrence.freq"',
		'name="recurrence.interval"',
		'name="recurrence.weekdays[]"',
		'name="recurrence.ordinal"',
		'name="recurrence.weekday"',
		'name="recurrence.end"',
		'name="recurrence.count"',
	]) {
		expect(html).toContain(field);
	}
	expect(html).toMatch(/January 4, 2027/);
	expect(html).toMatch(/<ol aria-labelledby="recurrence-preview"/);
});
