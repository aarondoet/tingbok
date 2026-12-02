import { describe, expect, it } from "vitest";
import { seeds } from "./index.ts";
import { createRandom, fillFrom, streamSeed } from "./random.ts";
import { parseSeedArgs } from "./seed.ts";

describe("createRandom", () => {
	it("repeats for the same seed and differs between seeds", () => {
		const take = (seed: number) => {
			const random = createRandom(seed);
			return Array.from({ length: 5 }, () => random());
		};
		expect(take(42)).toEqual(take(42));
		expect(take(42)).not.toEqual(take(43));
	});

	it("stays within [0, 1)", () => {
		const random = createRandom(0);
		for (let i = 0; i < 10_000; i++) {
			const value = random();
			expect(value).toBeGreaterThanOrEqual(0);
			expect(value).toBeLessThan(1);
		}
	});
});

describe("streamSeed", () => {
	it("depends on the run seed and the seed's name, and is a 32-bit unsigned integer", () => {
		const a = streamSeed(1, "people");
		expect(a).toBe(streamSeed(1, "people"));
		expect(a).not.toBe(streamSeed(2, "people"));
		expect(a).not.toBe(streamSeed(1, "protocols"));
		expect(Number.isInteger(a) && a >= 0 && a <= 0xffffffff).toBe(true);
		expect(streamSeed(1, "Ærø 🎉")).toBe(streamSeed(1, "Ærø 🎉"));
	});
});

describe("fillFrom", () => {
	it("fills every byte reproducibly", () => {
		const fill = () => {
			const bytes = new Uint8Array(16);
			fillFrom(createRandom(7), bytes);
			return bytes;
		};
		expect(fill()).toEqual(fill());
		expect(fill().some((byte) => byte !== 0)).toBe(true);
	});
});

describe("parseSeedArgs", () => {
	it("reads --seed, defaulting to 1", () => {
		expect(parseSeedArgs([])).toBe(1);
		expect(parseSeedArgs(["--seed", "0"])).toBe(0);
		expect(parseSeedArgs(["x", "--seed", "4294967295"])).toBe(4294967295);
	});

	it("rejects a missing or invalid number", () => {
		for (const args of [
			["--seed"],
			["--seed", "-1"],
			["--seed", "1.5"],
			["--seed", "4294967296"],
		]) {
			expect(() => parseSeedArgs(args)).toThrow("--seed needs a whole number");
		}
	});
});

describe("the seed registry", () => {
	it("names every seed uniquely", () => {
		const names = seeds.map((seed) => seed.name);
		expect(new Set(names).size).toBe(names.length);
	});
});
