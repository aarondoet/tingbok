/**
 * Runs the golden generated modules (tests/fixtures/i18n/generated) and checks their types.
 * Type assertions are checked by `npm run check`; `@ts-expect-error` marks calls that must not
 * compile.
 */
import { describe, expect, expectTypeOf, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { m } from "../../../../tests/fixtures/i18n/generated/messages.js";
import type { Part } from "../runtime.ts";

const en = { locale: "en" };
const de = { locale: "de" };

describe("generated messages", () => {
	it("format plain texts, placeholders and selections", () => {
		expect(m.plain(undefined, de)).toBe("Startseite");
		expect(m.greeting({ name: "Anna" }, en)).toBe("Hello Anna");
		expect(m.items({ count: 1 }, de)).toBe("Ein Eintrag");
		expect(m.items({ count: 12 }, en)).toBe("12 items");
		expect(m.kind({ kind: "todo" }, en)).toBe("a todo");
		expect(m.kind({ kind: "todo" }, de)).toBe("etwas");
		expect(m.kind({ kind: "motion" }, en)).toBe("something");
		expect(m.total({ amount: 12.5 }, de)).toBe("Summe: 12,50 €");
		expect(m.total({ amount: 12.5 }, en)).toBe("Total: €12.50");
		expect(m.described(undefined, de)).toBe("Beschrieben");
	});

	it("fall back to English for a key missing in German", () => {
		expect(m.only_en(undefined, de)).toBe("Only in English");
	});

	it("format Temporal values in the definition's locale", () => {
		const at = Temporal.PlainDateTime.from("2026-12-24T18:30");
		expect(m.due({ at }, de)).toBe("Fällig 24.12.2026, 18:30");
		expect(m.due({ at }, en)).toMatch(/^Due Dec 24, 2026, 6:30\sPM$/);
	});

	it("return nested markup as parts and plain text without it", () => {
		expect(m.cta({ url: "/docs" }, en)).toBe(
			"Read the documentation or ask an admin.",
		);
		expect(
			m.cta.parts({ url: "/docs" }, en).filter((p) => typeof p !== "string"),
		).toEqual([
			{
				type: "markup",
				kind: "open",
				name: "link",
				options: { href: "/docs" },
			},
			{
				type: "markup",
				kind: "open",
				name: "b",
				options: {},
			},
			{
				type: "markup",
				kind: "close",
				name: "b",
				options: {},
			},
			{
				type: "markup",
				kind: "close",
				name: "link",
				options: {},
			},
			{
				type: "markup",
				kind: "open",
				name: "button",
				options: {},
			},
			{
				type: "markup",
				kind: "close",
				name: "button",
				options: {},
			},
			{
				type: "markup",
				kind: "standalone",
				name: "br",
				options: {},
			},
		]);
	});
});

describe("generated types", () => {
	it("type inputs, select keys and markup", () => {
		expectTypeOf(m.plain)
			.parameter(0)
			.toEqualTypeOf<Record<never, never> | undefined>();
		expectTypeOf(m.items).parameter(0).toEqualTypeOf<{ count: number }>();
		expectTypeOf(m.kind)
			.parameter(0)
			.toEqualTypeOf<{ kind: "protocol" | "todo" | (string & {}) }>();
		expectTypeOf(m.due).parameter(0).toEqualTypeOf<{
			at: Temporal.PlainDateTime | Temporal.ZonedDateTime | Temporal.Instant;
		}>();
		expectTypeOf(m.cta.parts).returns.toEqualTypeOf<Part[]>();
		expectTypeOf(m.cta.markup).toEqualTypeOf<
			| {
					b: { options: Record<never, never>; children: true };
					br: { options: Record<never, never> };
					button: { options: Record<never, never>; children: true };
					link: { options: { href: string }; children: true };
			  }
			| undefined
		>();
	});

	it("reject missing and mistyped inputs", () => {
		const check = () => {
			// @ts-expect-error: count is required
			m.items();
			// @ts-expect-error: count is a number
			m.items({ count: "3" });
			// @ts-expect-error: name is required
			m.greeting({});
			// @ts-expect-error: a plain date has no time
			m.due({ at: Temporal.PlainDate.from("2026-12-24") });
		};
		expect(check).toBeTypeOf("function");
	});
});
