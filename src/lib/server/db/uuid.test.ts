import { describe, expect, it } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import { uuidv7, uuidv7Instant } from "./uuid.ts";

const FORMAT =
	/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const at = (iso: string) => () => Temporal.Instant.from(iso);

describe("uuidv7", () => {
	it("has the version 7 and the RFC 9562 variant", () => {
		for (let i = 0; i < 100; i++) expect(uuidv7()).toMatch(FORMAT);
	});

	it("keeps version and variant whatever the random bytes are", () => {
		const ones = (bytes: Uint8Array) => bytes.fill(0xff);
		const zeros = (bytes: Uint8Array) => bytes.fill(0);
		const t = at("2026-12-24T18:30:00.123Z");
		expect(uuidv7(t, ones)).toBe("01a2a951-30bb-7fff-bfff-ffffffffffff");
		expect(uuidv7(t, zeros)).toBe("01a2a951-30bb-7000-8000-000000000000");
	});

	it("encodes the clock's millisecond", () => {
		const instant = "2026-03-29T01:00:00.999Z";
		expect(uuidv7Instant(uuidv7(at(instant))).toString()).toBe(instant);
	});

	it("sorts by creation time", () => {
		const ids = [
			"2027-01-01T00:00:00Z",
			"2026-12-24T18:30:00.001Z",
			"2026-12-24T18:30:00Z",
			"1970-01-01T00:00:00Z",
		].map((iso) => uuidv7(at(iso)));
		expect([...ids].sort()).toEqual([...ids].reverse());
	});

	it("is random by default", () => {
		const t = at("2026-12-24T18:30:00Z");
		expect(uuidv7(t)).not.toBe(uuidv7(t));
	});
});
