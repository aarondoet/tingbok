import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { createBusCache } from "../bus/index.ts";
import type { Bus, BusMessage } from "../bus/types.ts";
import {
	FrontMatterSchemaError,
	type PluginClaim,
} from "#lib/syntax/frontmatter.ts";
import {
	createEffectiveSchemas,
	FRONT_MATTER_TOPIC,
	type SchemaSource,
} from "./schemas.ts";

/** A bus that only lets a test send `cache` messages and resyncs. */
function fakeBus() {
	const subscribers = new Set<(message: BusMessage) => void>();
	const resyncs = new Set<() => void>();
	const bus = {
		subscribe: (_channel: string, handler: (m: BusMessage) => void) => {
			subscribers.add(handler);
			return () => void subscribers.delete(handler);
		},
		onResync: (handler: () => void) => {
			resyncs.add(handler);
			return () => void resyncs.delete(handler);
		},
	} as unknown as Bus;
	return {
		bus,
		message: (payload: string) =>
			subscribers.forEach((handler) =>
				handler({ channel: "cache", payload, origin: "x", own: false }),
			),
		resync: () => resyncs.forEach((handler) => handler()),
	};
}

const source: SchemaSource = {
	type: {
		short: "bm",
		fields: [
			{
				key: "location",
				label: { en: "Location" },
				kind: "text",
				required: true,
			},
		],
	},
	claims: [],
};

function setup(
	load: (short: string) => Promise<SchemaSource> = async () => source,
	running: () => readonly PluginClaim[] = () => [],
) {
	const clock = new FakeClock();
	const fake = fakeBus();
	const cache = createBusCache(fake.bus, clock.now);
	const loader = vi.fn(load);
	const schemas = createEffectiveSchemas({
		cached: cache.cached.bind(cache),
		load: loader,
		running,
	});
	return { clock, fake, cache, loader, schemas };
}

describe("createEffectiveSchemas", () => {
	it("compiles a meeting type once and reuses the schema while it lives", async () => {
		const { loader, schemas } = setup();
		const first = await schemas.schemaFor("bm");
		const second = await schemas.schemaFor("bm");
		expect(second).toBe(first);
		expect(loader).toHaveBeenCalledTimes(1);
		expect(loader).toHaveBeenCalledWith("bm");
	});

	it("compiles the schema that the loaded definition and claims give", async () => {
		const { schemas } = setup();
		const schema = await schemas.schemaFor("bm");
		expect(
			v.safeParse(schema, { date: "2026-12-24", location: "Hall" }).success,
		).toBe(true);
		expect(
			v.safeParse(schema, { date: "2026-12-24", location: "" }).success,
		).toBe(false);
	});

	it("adds the claims of the running plugins, and compiles again when another set runs", async () => {
		let claims: PluginClaim[] = [];
		const { loader, schemas } = setup(undefined, () => claims);
		const without = await schemas.schemaFor("bm");
		const entry = { date: "2026-12-24", location: "Hall", guests: 2 };
		// An unclaimed key passes (the lint warns about it); a claimed one is checked.
		expect(v.safeParse(without, entry).success).toBe(true);
		claims = [{ pluginId: "x:guests", keys: { guests: v.array(v.string()) } }];
		const withClaim = await schemas.schemaFor("bm");
		expect(withClaim).not.toBe(without);
		expect(v.safeParse(withClaim, entry).success).toBe(false);
		expect(v.safeParse(withClaim, { ...entry, guests: ["Ada"] }).success).toBe(
			true,
		);
		// The same set again reads the cache.
		expect(await schemas.schemaFor("bm")).toBe(withClaim);
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it("drops the entry when a cache message names the front-matter topic", async () => {
		const { fake, loader, schemas } = setup();
		const first = await schemas.schemaFor("bm");
		fake.message("some-other-topic");
		expect(await schemas.schemaFor("bm")).toBe(first);
		expect(loader).toHaveBeenCalledTimes(1);

		fake.message(FRONT_MATTER_TOPIC);
		const reloaded = await schemas.schemaFor("bm");
		expect(reloaded).not.toBe(first);
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it("drops every entry on a resync, because a message may have been lost", async () => {
		const { fake, loader, schemas } = setup();
		await schemas.schemaFor("bm");
		fake.resync();
		await schemas.schemaFor("bm");
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it("loads again after the time to live, as the safety net", async () => {
		const { clock, loader, schemas } = setup();
		await schemas.schemaFor("bm");
		clock.advance("PT29S");
		await schemas.schemaFor("bm");
		expect(loader).toHaveBeenCalledTimes(1);
		clock.advance("PT2S");
		await schemas.schemaFor("bm");
		expect(loader).toHaveBeenCalledTimes(2);
	});

	it("keeps each meeting type apart", async () => {
		const { loader, schemas } = setup(async (short) => ({
			...source,
			type: { ...source.type, short },
		}));
		await schemas.schemaFor("bm");
		await schemas.schemaFor("pr");
		await schemas.schemaFor("pr");
		expect(loader.mock.calls).toEqual([["bm"], ["pr"]]);
	});

	it("does not cache a failed compile, so the next call tries again", async () => {
		const broken: SchemaSource = {
			type: {
				short: "bm",
				fields: [{ key: "x", label: {}, kind: "enum", required: false }],
			},
			claims: [],
		};
		const load = vi
			.fn<(short: string) => Promise<SchemaSource>>()
			.mockResolvedValueOnce(broken)
			.mockResolvedValueOnce(source);
		const { schemas } = setup(load);
		await expect(schemas.schemaFor("bm")).rejects.toBeInstanceOf(
			FrontMatterSchemaError,
		);
		await expect(schemas.schemaFor("bm")).resolves.toBeDefined();
		expect(load).toHaveBeenCalledTimes(2);
	});

	it("does not cache a failed load, so the next call tries again", async () => {
		const load = vi
			.fn<(short: string) => Promise<SchemaSource>>()
			.mockRejectedValueOnce(new Error("the database is busy"))
			.mockResolvedValueOnce(source);
		const { schemas } = setup(load);
		await expect(schemas.schemaFor("bm")).rejects.toThrow(
			"the database is busy",
		);
		await expect(schemas.schemaFor("bm")).resolves.toBeDefined();
		expect(load).toHaveBeenCalledTimes(2);
	});
});
