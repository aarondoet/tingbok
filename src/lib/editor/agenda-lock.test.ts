import { describe, expect, it } from "vitest";
import {
	refusesAgendaChange,
	structureLocked,
	type AgendaLock,
} from "./agenda-lock.ts";

const TEXT = "## One\n\nbody\n\n## Two\n";
const LOCKED: AgendaLock = { locked: true, override: false };

describe("structureLocked", () => {
	it("is true only for a locked agenda and a user without the override", () => {
		expect(structureLocked(LOCKED)).toBe(true);
		expect(structureLocked({ locked: true, override: true })).toBe(false);
		expect(structureLocked({ locked: false, override: false })).toBe(false);
		expect(structureLocked(undefined)).toBe(false);
	});
});

describe("refusesAgendaChange", () => {
	it("refuses a change of the headings or their order on a locked agenda", () => {
		expect(refusesAgendaChange(LOCKED, TEXT, `## Zero\n\n${TEXT}`)).toBe(true);
		expect(refusesAgendaChange(LOCKED, TEXT, TEXT.replace("Two", "Deux"))).toBe(
			true,
		);
	});

	it("allows a change of the content under the headings", () => {
		expect(
			refusesAgendaChange(LOCKED, TEXT, TEXT.replace("body", "body text")),
		).toBe(false);
	});

	it("allows any change for a user with the override, or on an unlocked agenda", () => {
		const changed = `## Zero\n\n${TEXT}`;
		expect(
			refusesAgendaChange({ locked: true, override: true }, TEXT, changed),
		).toBe(false);
		expect(
			refusesAgendaChange({ locked: false, override: false }, TEXT, changed),
		).toBe(false);
		expect(refusesAgendaChange(undefined, TEXT, changed)).toBe(false);
	});
});
