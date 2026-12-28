/*
 * The settings of a meeting type: the actions behind its section of the type form, and the job that lets the
 * calendar events of the coming protocols follow a change. With the calendar plugin, and without it.
 */
import {
	definePlugin,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import * as v from "valibot";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/en.json" with { type: "json" };
import { EVENTS_PAGE } from "./service.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_meetings_", Object.keys(en)),
);

const MEETINGS = "builtin:meetings" as PluginId;
const CALENDAR = "builtin:calendar" as PluginId;
const BOARD = "type-board";
const TX = {} as never;
const JOB = `${MEETINGS}/type-events`;

const DEFAULTS = {
	defaultUrl: "",
	createAtCompile: false,
	calendar: {
		pushToCalendars: true,
		calendarAudience: "readers",
		calendarGroups: [],
		inviteExpected: true,
		knownGroups: ["board", "staff"],
	},
};

/** The source keys the fake calendar was asked to write, with their audience, and to remove. */
const written: { sourceKey: string; audience: unknown }[] = [];
const removed: string[] = [];

const texts = sampleMessages("plugin_builtin_calendar_", [
	"title",
	"description",
]);
const fakeCalendar: TestPlugin = {
	manifest: definePlugin({
		id: CALENDAR,
		version: "0.10.0",
		apiVersion: "^0.0.0",
		title: texts.m.title as never,
		description: texts.m.description as never,
	}),
	server: {
		actions: {},
		setup: () => ({
			upsertEvent: async (input: { sourceKey: string; audience: unknown }) => {
				written.push({ sourceKey: input.sourceKey, audience: input.audience });
			},
			removeEvent: async (sourceKey: string) => {
				removed.push(sourceKey);
			},
			attendeesOf: async () => [],
			registerSourceKind: () => {},
		}),
	} as never,
};

/** An attendance stand-in that can say that other people are expected at the meetings of a type. */
let sayExpected: (typeId: string) => Promise<void>;
const fakeAttendance: TestPlugin = {
	manifest: definePlugin({
		id: "builtin:attendance" as PluginId,
		version: "0.9.0",
		apiVersion: "^0.0.0",
		title: texts.m.title as never,
		description: texts.m.description as never,
	}),
	server: {
		actions: {},
		setup: (ctx: ServerContext) => {
			const event = ctx.events.define(
				"expected.changed",
				v.object({ typeId: v.string() }),
			);
			sayExpected = (typeId) =>
				ctx.db.transaction((tx) => event.emit(tx, { typeId }));
			return { expectedPeople: async () => [] };
		},
	} as never,
};

/** One more coming protocol than a page holds, one that is over, and one of another type. */
const protocolOf = (id: string, date: string, typeId = BOARD) => ({
	id,
	slug: id,
	typeId,
	date,
	publicText: "",
	internalText: "",
});
const protocols = [
	...Array.from({ length: EVENTS_PAGE + 1 }, (_, n) =>
		protocolOf(`coming-${String(n).padStart(2, "0")}`, "2999-01-01"),
	),
	protocolOf("over", "2000-01-01"),
	protocolOf("other", "2999-01-01", "type-other"),
];

const database = await useTestDatabase();
let host: TestHost;
let withoutCalendar: TestHost;
/** How many jobs were queued before the test. */
let queued = 0;

beforeAll(async () => {
	const manifest = (await import("./manifest.ts")).default;
	const server = (await import("./server.ts")).default;
	const plugin: TestPlugin = {
		manifest,
		server: server as never,
		migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
	};
	const options = {
		database: databaseFromEnv(database.env),
		protocols,
		types: [
			{
				id: BOARD,
				name: "Board",
				// Everyone may read it; the other access lists name two groups.
				readers: { everyone: true, groups: ["board", "staff"] },
			},
		],
	};
	host = await createTestHost({
		...options,
		plugins: [fakeCalendar, fakeAttendance, plugin],
	});
	withoutCalendar = await createTestHost({ ...options, plugins: [plugin] });
	expect([...host.failures, ...withoutCalendar.failures]).toEqual([]);
});
afterAll(async () => {
	await host?.close();
	await withoutCalendar?.close();
});
beforeEach(() => {
	written.length = 0;
	removed.length = 0;
	queued = host.enqueued.length;
});

/** The jobs that rewrite events, queued since the test began. */
const jobs = () =>
	host.enqueued.slice(queued).filter((job) => job.name === JOB);

const run = (on: TestHost, name: string, input: Record<string, unknown>) =>
	on
		.db(MEETINGS)
		.transaction(async (tx) =>
			on
				.action(MEETINGS, name)!
				.def.handler(
					{ typeId: BOARD, ...input } as never,
					{ db: tx, actor: { kind: "user", id: "manager" } } as never,
				),
		);

/** Tells the plugin that settings changed, as the host does after it stored them; returns the jobs it queued. */
async function changed(change: Record<string, unknown>) {
	await host.hooks.core.run(
		"settings.changed",
		{
			pluginId: MEETINGS,
			scope: "meetingType",
			scopeId: BOARD,
			changed: ["calendarAudience"],
			...change,
		} as never,
		{ tx: TX },
	);
	await host.deliverEvents();
	return jobs();
}

describe("the section of the meeting type form", () => {
	it("is for those who manage the type", () => {
		for (const name of ["typeSettings", "saveTypeSettings"]) {
			expect(host.action(MEETINGS, name)!.def).toMatchObject({
				permission: "core:meeting-type.manage",
				meetingType: "typeId",
			});
		}
	});

	it("reads the defaults with the groups to choose from, and stores what was entered", async () => {
		await expect(run(host, "typeSettings", {})).resolves.toEqual(DEFAULTS);
		await expect(
			run(host, "saveTypeSettings", {
				defaultUrl: " https://meet.example.org/board ",
				createAtCompile: true,
				calendar: {
					pushToCalendars: true,
					calendarAudience: "groups",
					calendarGroups: ["board", "guests"],
					inviteExpected: false,
				},
			}),
		).resolves.toEqual({ invalidUrl: false });
		await expect(run(host, "typeSettings", {})).resolves.toEqual({
			defaultUrl: "https://meet.example.org/board",
			createAtCompile: true,
			calendar: {
				pushToCalendars: true,
				calendarAudience: "groups",
				calendarGroups: ["board", "guests"],
				inviteExpected: false,
				knownGroups: ["board", "staff"],
			},
		});
	});

	it("stores nothing when the URL is not allowed", async () => {
		const before = await run(host, "typeSettings", {});
		await expect(
			run(host, "saveTypeSettings", {
				defaultUrl: "http://meet.example.org",
				createAtCompile: false,
			}),
		).resolves.toEqual({ invalidUrl: true });
		await expect(run(host, "typeSettings", {})).resolves.toEqual(before);
	});

	it("keeps the calendar's settings when the form was saved without them", async () => {
		const before = (await run(host, "typeSettings", {})) as typeof DEFAULTS;
		await run(host, "saveTypeSettings", {
			defaultUrl: "",
			createAtCompile: false,
		});
		await expect(run(host, "typeSettings", {})).resolves.toEqual({
			defaultUrl: "",
			createAtCompile: false,
			calendar: before.calendar,
		});
	});

	it("leaves the calendar's settings out while the calendar plugin does not run", async () => {
		await expect(run(withoutCalendar, "typeSettings", {})).resolves.toEqual({
			defaultUrl: "",
			createAtCompile: false,
		});
	});
});

describe("the events after a change of the settings", () => {
	it("of the type's coming protocols are written again, page by page, under one key per page", async () => {
		await run(host, "saveTypeSettings", {
			defaultUrl: "",
			createAtCompile: false,
			calendar: {
				pushToCalendars: true,
				calendarAudience: "groups",
				calendarGroups: ["board"],
			},
		});
		const [first] = await changed({});
		expect(first).toMatchObject({
			payload: { typeId: BOARD },
			key: `${BOARD}:`,
		});
		await host.runJob(MEETINGS, "type-events", first!.payload);
		expect(written).toHaveLength(EVENTS_PAGE);

		const next = jobs()[1]!;
		const { after } = next.payload as { after: string };
		expect(next).toEqual({
			name: JOB,
			payload: { typeId: BOARD, after },
			key: `${BOARD}:${after}`,
		});
		await host.runJob(MEETINGS, "type-events", next.payload);
		expect(jobs()).toHaveLength(2);

		expect(written.map((event) => event.sourceKey)).toEqual(
			protocols
				.filter(({ id }) => id.startsWith("coming-"))
				.map(({ id }) => `${MEETINGS}/meeting:${id}`),
		);
		expect(written[0]!.audience).toEqual({
			groups: ["board"],
			sharedCalendar: true,
		});
	});

	it.each([
		["the type was saved, which may have renamed it", "type.save"],
		["the type's access lists changed", "type.access-changed"],
	] as const)("are written again after %s", async (_, point) => {
		await host.hooks.core.run(point, { typeId: BOARD }, { tx: TX });
		await host.deliverEvents();
		expect(jobs()).toEqual([
			{ name: JOB, payload: { typeId: BOARD }, key: `${BOARD}:` },
		]);
	});

	it("are written again when other people are expected at the meetings", async () => {
		await sayExpected(BOARD);
		await host.deliverEvents();
		expect(jobs()).toEqual([
			{ name: JOB, payload: { typeId: BOARD }, key: `${BOARD}:` },
		]);
	});

	it("stay as they are after a change that is not about them", async () => {
		await expect(changed({ changed: ["createAtCompile"] })).resolves.toEqual(
			[],
		);
		await expect(changed({ pluginId: CALENDAR })).resolves.toEqual([]);
		await expect(
			changed({ scope: "global", scopeId: undefined }),
		).resolves.toEqual([]);
	});
});
