/*
 * Motions that were decided outside of a protocol (`createOutside`, `recordOutside`): who sees them before and
 * after the protocol that records them is published, and what the plugin's lists, pages, exports and datasets say.
 */
import type { PluginId } from "@tingbok/plugin-sdk";
import {
	type ActorRef,
	createTestHost,
	databaseFromEnv,
	datasetChecks,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import peopleManifest from "../people/manifest.ts";
import { handleClaim, person } from "../people/schema.ts";
import peopleServer from "../people/server.ts";
import type { MotionDto, OutsideDto, PlaceDto } from "./actions.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import {
	motion,
	motionAppearance,
	motionOccurrence,
	motionOutside,
	motionProtocol,
} from "./schema.ts";
import server from "./server.ts";
import type { MotionsExports, OutsideMotion } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_motions_", Object.keys(en)),
);

const MOTIONS = "builtin:motions" as PluginId;
const PEOPLE = "builtin:people" as PluginId;
const INSIDER = { kind: "user", id: "u-insider" } as const;
const READER = { kind: "user", id: "u-reader" } as const;
const database = await useTestDatabase();
const migrationsOf = (path: string) =>
	fileURLToPath(new URL(path, import.meta.url));

const resolution = (over: Partial<OutsideMotion> = {}): OutsideMotion => ({
	key: "r-1",
	typeId: "board",
	decidedAt: Temporal.PlainDateTime.from("2026-06-01T18:30"),
	status: "accepted",
	body: "Buy ten chairs",
	votes: "7/1/1",
	...over,
});

const open: { close(): Promise<void> }[] = [];
afterEach(async () => {
	for (const host of open.splice(0)) await host.close();
});

/** A host without any motion, in which only `u-insider` reads the internal parts. */
async function start(protocols: TestProtocol[] = [], keep = false) {
	const host = await createTestHost({
		plugins: [
			{
				manifest: peopleManifest as never,
				server: peopleServer as never,
				migrations: migrationsOf("../people/drizzle"),
			},
			{
				manifest: manifest as never,
				server: server as never,
				migrations: migrationsOf("./drizzle"),
			},
		],
		database: databaseFromEnv(database.env),
		protocols,
		protocolAccess: { internal: [INSIDER.id] },
		types: [{ id: "board", name: "Board", internalReaders: [INSIDER.id] }],
	});
	if (!keep) open.push(host);
	const db = host.db(MOTIONS);
	for (const table of [
		motion,
		motionAppearance,
		motionOccurrence,
		motionOutside,
		motionProtocol,
	]) {
		await db.delete(table);
	}
	const api = host.exportsOf(MOTIONS) as MotionsExports;
	const call = async <T>(
		name: string,
		input: Record<string, unknown>,
		actor: ActorRef,
	): Promise<T> => {
		const { handler } = host.action(MOTIONS, name)!.def;
		return (await db.transaction(async (tx) =>
			handler(input as never, { db: tx, actor: actor as never }),
		)) as T;
	};
	return {
		host,
		db,
		api,
		get: (id: string, actor: ActorRef = INSIDER) =>
			call<{ motion?: MotionDto; places: PlaceDto[]; outside?: OutsideDto }>(
				"get",
				{ id },
				actor,
			),
		list: async (actor: ActorRef = INSIDER) =>
			(await call<{ motions: MotionDto[] }>("list", {}, actor)).motions,
		fire: async (point: string, protocolId: string) => {
			await db.transaction((tx) =>
				host.hooks.run(point as never, { protocolId, typeId: "board" }, { tx }),
			);
			await host.deliverEvents();
		},
	};
}

const recording = (status: "draft" | "published" = "draft"): TestProtocol => ({
	id: "p-1",
	slug: "board-1",
	typeId: "board",
	title: "Board meeting",
	date: "2026-06-20",
	status,
	publicText: "",
	internalText: "",
	blocks: [],
});

describe("a motion decided outside of a protocol", () => {
	it("is created once per key, and says that it is decided", async () => {
		const { host, api, get, list } = await start();
		const { motionId } = await api.createOutside(
			resolution({
				proposers: ["Stranger"],
				tags: ["furniture"],
				rationale: "By circulation",
			}),
		);
		expect(motionId).toMatch(/^M-\d+$/);
		// A second run gives the same motion and changes nothing.
		await expect(
			api.createOutside(resolution({ status: "declined" })),
		).resolves.toEqual({ motionId });
		const other = await api.createOutside(resolution({ key: "r-2" }));
		expect(other.motionId).not.toBe(motionId);

		const { motion: found, places, outside } = await get(motionId);
		expect(found).toMatchObject({
			id: motionId,
			typeName: "Board",
			status: "accepted",
			votes: "7/1/1",
			rationale: "By circulation",
			proposers: [{ written: "Stranger" }],
			tags: ["furniture"],
			body: "Buy ten chairs",
			createdOn: "2026-06-01",
			draft: true,
			outside: true,
			appearances: 0,
		});
		expect(found).not.toHaveProperty("category");
		expect(places).toEqual([]);
		expect(outside).toEqual({ date: "2026-06-01" });
		expect((await list()).map((entry) => entry.id).sort()).toEqual(
			[motionId, other.motionId].sort(),
		);
		await expect(
			host.as(INSIDER, () => api.get(motionId)),
		).resolves.toMatchObject({ outside: true, protocolIds: [] });
		// raw-sql: the plugin's own outbox, read as the migrating login.
		const decided =
			await host.admin`SELECT id FROM plugin_builtin_motions._outbox WHERE name = 'builtin:motions/motion.decided' AND payload->>'motionId' = ${motionId}`;
		expect(decided).toHaveLength(1);
	});

	it("shows itself to other readers only once the protocol that records it is published", async () => {
		const protocol = recording();
		const { host, api, get, list, fire } = await start([protocol]);
		const { motionId } = await api.createOutside(resolution());
		const seenBy = async (actor: ActorRef) => ({
			page: (await get(motionId, actor)).motion !== undefined,
			list: (await list(actor)).length > 0,
			api:
				(await host.as(actor, () => api.get(motionId))) !== undefined &&
				(await host.as(actor, () => api.list())).length > 0,
		});
		const all = { page: true, list: true, api: true };
		const none = { page: false, list: false, api: false };
		expect(await seenBy(INSIDER)).toEqual(all);
		expect(await seenBy(READER)).toEqual(none);
		await expect(api.decisionOf(motionId)).resolves.toBeUndefined();

		// Named by a protocol that was not compiled yet, and then by a draft: still internal.
		await expect(
			api.recordOutside({ motionId, protocolId: protocol.id }),
		).resolves.toEqual({ found: true });
		expect(await seenBy(READER)).toEqual(none);
		await fire("protocol.compiled", protocol.id);
		expect(await seenBy(READER)).toEqual(none);
		await expect(api.decisionOf(motionId)).resolves.toEqual({});

		protocol.status = "published";
		await fire("protocol.publish", protocol.id);
		expect(await seenBy(READER)).toEqual(all);
		expect(await get(motionId, READER)).toMatchObject({
			motion: { draft: false, status: "accepted" },
			outside: {
				date: "2026-06-01",
				protocol: {
					slug: "board-1",
					title: "Board meeting",
					date: "2026-06-20",
				},
			},
		});
		await expect(
			host.as(READER, () => api.decisionOf(motionId)),
		).resolves.toEqual({
			status: "accepted",
			protocolId: "p-1",
			date: "2026-06-01",
		});

		// Taking the record back, or losing the protocol, hides it again.
		await api.recordOutside({ motionId, protocolId: null });
		expect(await seenBy(READER)).toEqual(none);
		await api.recordOutside({ motionId, protocolId: protocol.id });
		expect(await seenBy(READER)).toEqual(all);
		await fire("protocol.delete", protocol.id);
		expect(await seenBy(READER)).toEqual(none);
		expect(await seenBy(INSIDER)).toEqual(all);
	});

	it("names the record by its address when the protocol has no title", async () => {
		const protocol = recording();
		delete protocol.title;
		const { api, get } = await start([protocol]);
		const { motionId } = await api.createOutside(resolution());
		await api.recordOutside({ motionId, protocolId: protocol.id });
		expect((await get(motionId)).outside?.protocol?.title).toBe("board-1");
	});

	it("is written only by the system and only by the plugin that made it", async () => {
		const { host, api } = await start();
		await expect(
			host.as(INSIDER, () => api.createOutside(resolution())),
		).rejects.toThrow("createOutside");
		await expect(
			host.as(INSIDER, () =>
				api.recordOutside({ motionId: "M-1", protocolId: null }),
			),
		).rejects.toThrow("recordOutside");
		const { motionId } = await api.createOutside(resolution());
		const others = host.access(PEOPLE).get(MOTIONS) as
			MotionsExports | undefined;
		await expect(
			others!.recordOutside({ motionId, protocolId: "p-1" }),
		).resolves.toEqual({ found: false });
		await expect(
			api.createOutside(resolution({ key: "r-3", body: "  " })),
		).rejects.toThrow();
	});

	it("tells the lint of a later protocol what was decided, for readers of the internal parts", async () => {
		const later = recording();
		const { host, api } = await start([later]);
		const { motionId } = await api.createOutside(resolution());
		const known = async (actor: ActorRef) => {
			const answers = (await host.hooks.run(
				"lint.occurrences" as never,
				{ protocolId: later.id, actor } as never,
			)) as unknown as {
				namespace: string;
				occurrences: { id: string; status?: string }[];
			}[];
			return answers
				.find((answer) => answer.namespace === "M")!
				.occurrences.find((entry) => entry.id === motionId);
		};
		expect(await known(INSIDER)).toEqual({
			id: motionId,
			protocolId: "",
			status: "accepted",
			body: "Buy ten chairs",
		});
		expect(await known(READER)).toEqual({ id: motionId, protocolId: "" });
	});

	it("reaches an export of its meeting type only after its record is published", async () => {
		const protocol = recording();
		const later: TestProtocol = {
			...recording(),
			id: "p-2",
			slug: "board-2",
			date: "2026-07-20",
		};
		const { host, api, fire } = await start([protocol, later]);
		const { motionId } = await api.createOutside(resolution());
		const head = () =>
			host.hooks.run(
				"export.pdf.block" as never,
				{
					protocolId: "p-2",
					typeId: "board",
					block: "motion",
					attributes: { id: motionId },
				},
				{ inner: async () => "" } as never,
			);
		expect(JSON.stringify(await head())).not.toContain("7/1/1");
		await api.recordOutside({ motionId, protocolId: "p-1" });
		protocol.status = "published";
		await fire("protocol.compiled", "p-1");
		expect(JSON.stringify(await head())).toContain("status_accepted");
	});
});

// -- The dataset ------------------------------------------------------------------------------------

const KEY = `${MOTIONS}/outside`;

/** Two decisions: Ada proposed the older one and Max voted; the newer one names nobody. */
async function seeded() {
	const { host, api } = await start([recording("published")], true);
	const registry = host.db(PEOPLE);
	await registry.delete(handleClaim);
	await registry.delete(person);
	for (const [id, handle] of [
		["P-1", "ada"],
		["P-2", "max"],
	] as const) {
		await registry.insert(person).values({
			id,
			handle,
			displayName: handle,
			kind: "contact",
			createdBy: "u",
		});
		await registry
			.insert(handleClaim)
			.values({ handle, ownerKind: "person", ownerId: id });
	}
	const older = await api.createOutside(
		resolution({
			proposers: ["ada", "Stranger"],
			votes: { for: ["ada", "max"], against: [], abstain: "M" },
		}),
	);
	await api.recordOutside({ motionId: older.motionId, protocolId: "p-1" });
	await api.createOutside(
		resolution({
			key: "r-2",
			typeId: "club",
			decidedAt: Temporal.PlainDateTime.from("2026-08-01T10:00"),
		}),
	);
	return {
		host,
		api,
		older: older.motionId,
		cutoff: Temporal.Instant.from("2026-07-01T00:00:00Z"),
		owners: { person: "P-1", protocol: "p-1", meetingType: "board" },
	};
}

for (const check of datasetChecks({ dataset: KEY, setup: seeded })) {
	it(check.name, check.run);
}

describe("the dataset of the decisions outside", () => {
	const disclose = (
		host: Awaited<ReturnType<typeof seeded>>["host"],
		id: string,
		actor: ActorRef,
	) =>
		host
			.as(actor, () =>
				host.datasets.disclose(KEY, {
					ids: [id],
					subject: { person: ["P-1"] },
					locale: "en",
					timeZone: "UTC",
				}),
			)
			.then(([record]) => record!);

	it("is part of the instance's export, with everybody it names as owners", async () => {
		const { host, older } = await seeded();
		open.push(host);
		expect(
			host.datasets.all().find((entry) => entry.key === KEY),
		).toMatchObject({ bulkExport: true });
		const [record] = await host.datasets.export(KEY, [older]);
		expect(record).toMatchObject({
			owners: {
				person: ["P-1", "P-2"],
				protocol: ["p-1"],
				meetingType: ["board"],
			},
			data: {
				motionId: older,
				pluginId: MOTIONS,
				key: "r-1",
				status: "accepted",
				proposers: ["ada", "Stranger"],
			},
		});
		await expect(host.datasets.titles(KEY, [older])).resolves.toEqual(
			new Map([[older, older]]),
		);
		// The motions themselves name no protocol as their origin.
		const [projected] = await host.datasets.export(`${MOTIONS}/motions`, [
			older,
		]);
		expect(projected).toMatchObject({ data: { originProtocolId: null } });
	});

	it("tells a person only about themselves", async () => {
		const { host, api, older } = await seeded();
		open.push(host);
		const { motionId: counted } = await api.createOutside(
			resolution({ key: "r-3", proposers: ["ada"] }),
		);
		expect(await disclose(host, older, INSIDER)).toMatchObject({
			others: 2,
			internal: 0,
			data: {
				proposers: ["ada"],
				votes: { for: ["ada"], against: [], abstain: "M" },
				body: "Buy ten chairs",
			},
		});
		expect(await disclose(host, counted, { kind: "system" })).toMatchObject({
			others: 0,
			data: { votes: "7/1/1", proposers: ["ada"] },
		});
	});

	it("leaves out what the exporting user may not read", async () => {
		const { host, older } = await seeded();
		open.push(host);
		const record = await disclose(host, older, READER);
		expect(record).toMatchObject({
			internal: 1,
			data: { status: null, votes: null, proposers: [], body: null },
		});
		expect(JSON.stringify(record)).not.toContain("chairs");
	});
});
