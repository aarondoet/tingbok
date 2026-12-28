import {
	definePlugin,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	conformanceChecks,
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import * as v from "valibot";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useLocale } from "../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../tests/helpers/postgres.ts";
import {
	ATTACHMENT_MAX,
	ATTACHMENTS_PATH,
	declared,
	type TargetState,
} from "./actions.ts";
import manifest from "./manifest.ts";
import { importedProtocol, newNumber } from "./schema.ts";
import server from "./server.ts";

const ID = "tingbok:import" as PluginId;
const HERE = "0198c000-0000-7000-8000-000000000001";
const uuid = (n: number) =>
	`0198c000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const key = (n: number) => `protocol:${uuid(n)}`;

const { env } = await useTestDatabase();
useLocale("en");

// -- What the plugin uses of the people plugin ------------------------------------------------------------

let guests: string[] = [];
beforeEach(() => {
	guests = [];
});
const people: TestPlugin = {
	manifest: definePlugin({
		id: "builtin:people" as PluginId,
		version: "0.6.0",
		apiVersion: ">=0.0.0",
		title: manifest.title,
		description: manifest.description,
	}),
	server: {
		actions: {},
		setup: () => ({
			resolveHandle: async (handle: string) => {
				if (handle === "team") return { type: "people-group", groupId: "G-1" };
				if (handle !== "ada" && handle !== "old") return undefined;
				return {
					type: "person",
					personId: "P-70",
					displayName: "Ada Adler",
					archived: handle === "old",
				};
			},
			createGuest: async ({ displayName }: { displayName: string }) => {
				guests.push(displayName);
				return { personId: `P-${100 + guests.length}` };
			},
		}),
	} as never,
};
/** Whether a plugin runs that gives motions and todos their numbers. */
let numbered = true;
const plugin: TestPlugin = {
	manifest,
	server: {
		...server,
		setup: (ctx: ServerContext) =>
			server.setup({
				...ctx,
				protocols: {
					...ctx.protocols,
					issueIds: (input) =>
						numbered ? ctx.protocols.issueIds(input) : Promise.resolve([]),
				},
			}),
	} as never,
	migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
};
/** Lets the tests read the protocols. */
let reader: ServerContext;
const witness: TestPlugin = {
	manifest: definePlugin({
		id: "test:witness" as PluginId,
		version: "1.0.0",
		apiVersion: ">=0.0.0",
		title: manifest.title,
		description: manifest.description,
	}),
	server: {
		actions: {},
		setup: (ctx: ServerContext) => {
			reader = ctx;
		},
	} as never,
};
const plugins = [people, plugin];

for (const check of conformanceChecks({
	plugins,
	id: ID,
	database: () => databaseFromEnv(env),
})) {
	it(check.name, check.run);
}

// -- The host -------------------------------------------------------------------------------------------

let host: TestHost;
let refused: string[] = [];
beforeEach(async () => {
	refused = [];
	numbered = true;
	host = await createTestHost({
		plugins: [...plugins, witness],
		database: databaseFromEnv(env),
		types: [
			{ id: uuid(901), name: "Board", shortName: "BO" },
			{ id: uuid(902), name: "Secret", shortName: "SE" },
		],
		protocols: [
			{ id: HERE, slug: "bo-1", publicText: "", internalText: "Here" },
		],
		protocolAccess: { internal: ["admin"], edit: ["admin"] },
		users: [
			{ id: "admin", name: "Admin", email: "a@example.org", locale: "de" },
		] as never,
		permits: (_actor, permission, resource) =>
			!refused.includes(permission) &&
			!(
				permission === "core:protocol.create" &&
				resource !== undefined &&
				"typeId" in resource &&
				resource.typeId === uuid(902)
			),
	});
	expect([...host.failures]).toEqual([]);
	await db().delete(importedProtocol);
	await db().delete(newNumber);
});
afterEach(() => host.close());

const db = () => host.db(ID);
const ADMIN = { kind: "user", id: "admin" } as const;

/** Runs an action as the app does: checked, for the admin, and in a transaction of its own. */
async function run<Name extends keyof typeof declared>(
	name: Name,
	input: v.InferInput<(typeof declared)[Name]["input"]>,
): Promise<v.InferOutput<(typeof declared)[Name]["output"]>> {
	const { def } = host.action(ID, name)!;
	expect(def.permission).toBe("tingbok:import.use");
	const { input: schema, output } = declared[name];
	return v.parse(
		output,
		await db().transaction(async (tx) =>
			def.handler(
				v.parse(schema, input) as never,
				{ db: tx, actor: ADMIN } as never,
			),
		),
	) as never;
}

function send(n: number, name: string, content = "bytes") {
	const [{ path, route: added }] = host.surfaces(ID).routes as unknown as [
		{
			path: string;
			route: {
				permission: string;
				maxBytes: number;
				handler(form: FormData, ctx: unknown): Promise<unknown>;
			};
		},
	];
	expect(ATTACHMENTS_PATH.endsWith(`/tingbok/import${path}`)).toBe(true);
	expect(added.permission).toBe("tingbok:import.use");
	expect(added.maxBytes).toBe(ATTACHMENT_MAX);
	const form = new FormData();
	form.set("key", key(n));
	form.set("name", name);
	form.set("access", "public");
	form.set("file", new File([content], name, { type: "text/plain" }));
	return host.as(ADMIN, () =>
		db().transaction((tx) => added.handler(form, { db: tx, actor: ADMIN })),
	);
}

const begin = async (
	numbers: number[],
	who: v.InferInput<(typeof declared)["begin"]["input"]>["people"] = [],
) => (await run("begin", { keys: numbers.map(key), people: who })).batchId;
const create = (
	batchId: string,
	n: number,
	text: string,
	date = "2026-01-05",
) => run("create", { batchId, key: key(n), typeId: uuid(901), date, text });
const write = (n: number, text: string) => run("write", { key: key(n), text });
const finish = (n: number, to: TargetState = "planned") =>
	run("finish", { key: key(n), to });

const rowOf = async (n: number) =>
	(
		await db()
			.select()
			.from(importedProtocol)
			.where(eq(importedProtocol.key, key(n)))
	)[0];

/** The protocol of a key as it is now. */
const protocolOf = async (n: number) => {
	const { protocolId } = (await rowOf(n))!;
	return host.as(ADMIN, async () => {
		const { status, date } = (await reader.protocols.get(protocolId))!;
		return {
			protocolId,
			status,
			date: date.toString(),
			text: await reader.protocols.readText(protocolId, {
				version: "internal",
			}),
			files: (await reader.attachments.list(protocolId)).map(
				({ name, access }) => `${name} ${access}`,
			),
		};
	});
};

const MOTION = (id: string) =>
	`\`\`\`motion\n---\nid: ${id}\n---\nWe agree.\n\`\`\`\n`;

it("is for those with its permission, also in the navigation", async () => {
	const [{ predicate }] = host.availabilityPredicates() as never as [
		{ predicate: () => Promise<boolean> },
	];
	expect(await host.as(ADMIN, predicate)).toBe(true);
	refused = ["tingbok:import.use"];
	expect(await host.as(ADMIN, predicate)).toBe(false);
});

it("compares the files with the instance, and changes nothing", async () => {
	const batchId = await begin([2, 3]);
	const created = await create(batchId, 2, "Two");
	await create(batchId, 3, "Three");
	await write(3, "Three");
	await finish(3);
	const answer = await run("compare", {
		keys: [
			`protocol:${HERE}`,
			key(2),
			key(3),
			key(4),
			`file:${"0".repeat(64)}`,
		],
		handles: ["ada", "ada", "team", "old", "nobody"],
	});
	expect(answer).toEqual({
		types: [{ id: uuid(901), name: "Board", shortName: "BO" }],
		known: [
			{ key: `protocol:${HERE}`, path: "/protocols/bo-1", as: "original" },
			{ key: key(2), path: created.path, as: "unfinished" },
			{ key: key(3), path: expect.any(String), as: "imported" },
		],
		people: [{ personId: "P-70", handle: "ada", name: "Ada Adler" }],
	});
});

it("imports protocols with new numbers that references follow, in every order", async () => {
	const texts = {
		2: `---\ndate: 2026-01-05 18:30\nattendees: ["P-1","P-2","P-3","ada"]\n---\n\n## One\n\n${MOTION("M-1")}\nSee [[M-2]] and [[M-9]].\n`,
		3: `---\ndate: 2026-02-05\n---\n\n## Two\n\n${MOTION("M-2")}\nAfter [[M-1]].\n`,
	};
	const batchId = await begin(
		[2, 3],
		[
			{ source: "P-1", is: { personId: "P-70" } },
			{ source: "P-2", is: { guest: " Ben " } },
		],
	);
	expect(guests).toEqual(["Ben"]);
	await create(batchId, 2, texts[2], "2026-01-05 18:30");
	await create(batchId, 3, texts[3], "2026-02-05");
	// Until its text is written a protocol is empty.
	expect((await protocolOf(2)).text).not.toContain("motion");

	expect(await write(2, texts[2])).toEqual({ leftOut: ["P-3"] });
	expect(await write(3, texts[3])).toEqual({ leftOut: [] });
	const [one, two] = [await protocolOf(2), await protocolOf(3)];
	expect(one.date).toBe("2026-01-05T18:30:00");
	expect(one.text).toContain('attendees: ["P-70","P-101","ada"]');
	expect(one.text).toContain("id: M-1001\n");
	expect(one.text).toContain("See [[M-1002]] and M-9.");
	expect(two.date).toBe("2026-02-05");
	expect(two.text).toContain("id: M-1002\n");
	expect(two.text).toContain("After [[M-1001]].");
});

it("writes a meeting that is over as text, in the language of who imports", async () => {
	const meeting = (date: string) =>
		`\`\`\`meeting\n---\ndate: ${date}\ntitle: Budget\n---\n\`\`\`\n`;
	const text = `## End\n\n${meeting("2020-02-01")}\n${meeting("2999-02-01")}`;
	const batchId = await begin([2]);
	await create(batchId, 2, text);
	await write(2, text);
	const { text: written } = await protocolOf(2);
	expect(written).toContain("Nächste Sitzung: 1. Februar 2020, Budget");
	expect(written).toContain("date: 2999-02-01");
	expect(written).not.toContain("2020-02-01");
});

it("moves a protocol to the state somebody chose, and tells of it once", async () => {
	// raw-sql: the plugin's role may only insert into its outbox.
	await host.admin`DELETE FROM plugin_tingbok_import._outbox`;
	const batchId = await begin([2, 3, 4]);
	for (const [n, to] of [
		[2, "planned"],
		[3, "in-progress"],
		[4, "draft"],
	] as const) {
		await create(batchId, n, "Text");
		await write(n, "Text");
		await finish(n, to);
		expect((await protocolOf(n)).status).toBe(to);
		await expect(finish(n, to)).rejects.toThrow("No import");
	}
	// raw-sql: as above.
	const told = await host.admin<{ name: string; payload: unknown }[]>`
		SELECT name, payload FROM plugin_tingbok_import._outbox ORDER BY id`;
	expect(told.map(({ name }) => name)).toEqual(
		Array(3).fill("tingbok:import/protocol.imported"),
	);
	expect(told.map(({ payload }) => payload)).toEqual(
		await Promise.all(
			[2, 3, 4].map(async (n) => ({
				protocolId: (await rowOf(n))!.protocolId,
			})),
		),
	);
});

it("adds an attachment once, however often it is sent", async () => {
	const batchId = await begin([2]);
	await create(batchId, 2, "Text");
	expect(await send(2, "Plan.pdf")).toEqual({ added: true });
	expect(await send(2, "plan.pdf")).toEqual({ added: false });
	expect((await protocolOf(2)).files).toEqual(["Plan.pdf public"]);
	await write(2, "Text");
	await finish(2);
	await expect(send(2, "late.pdf")).rejects.toThrow("No import");
});

it("goes on where an import broke off, with the same numbers and people", async () => {
	const text = `---\nattendees: ["P-1"]\n---\n\n${MOTION("M-1")}`;
	const guest = [{ source: "P-1", is: { guest: "Ben" } }];
	const first = await begin([2, 3], guest);
	await create(first, 2, text);
	await write(2, text);

	// The same files again, with another one.
	const second = await begin([3, 2, 4], guest);
	expect(second).toBe(first);
	expect(guests).toEqual(["Ben"]);
	await create(second, 2, text);
	expect(await write(2, "Another text")).toEqual({ leftOut: [] });
	const { text: written } = await protocolOf(2);
	expect(written).toContain("id: M-1001\n");
	expect(written).toContain('["P-101"]');
	await create(second, 4, "After [[M-1]]");
	await write(4, "After [[M-1]]");
	expect((await protocolOf(4)).text).toContain("After [[M-1001]]");
	// From the draft on the state is reached too.
	await finish(2, "in-progress");
	await db()
		.update(importedProtocol)
		.set({ state: "written" })
		.where(eq(importedProtocol.key, key(2)));
	await finish(2, "draft");
	await db()
		.update(importedProtocol)
		.set({ state: "written" })
		.where(eq(importedProtocol.key, key(2)));
	await finish(2, "draft");
	expect((await protocolOf(2)).status).toBe("draft");
});

it("leaves a finished protocol alone, and imports a deleted one again", async () => {
	const batchId = await begin([2]);
	await create(batchId, 2, "Text");
	await write(2, "Text");
	await finish(2);
	await expect(create(batchId, 2, "Other")).rejects.toThrow("No import");
	await expect(write(2, "Other")).rejects.toThrow("No import");
	await expect(write(3, "Never begun")).rejects.toThrow("No import");

	const { protocolId } = await protocolOf(2);
	await host.hooks.core.run(
		"protocol.delete",
		{ protocolId, typeId: uuid(901) } as never,
		{ tx: db() as never },
	);
	await host.deliverEvents();
	expect(await rowOf(2)).toBeUndefined();
});

it("asks for more than a thousand numbers in parts", async () => {
	const many = Array.from({ length: 1001 }, (_, i) => `- [ ] T {#T-${i + 1}}`);
	const text = `${many.join("\n")}\n`;
	const batchId = await begin([2]);
	await create(batchId, 2, text);
	const numbers = await db().select().from(newNumber);
	expect(numbers).toHaveLength(1001);
	expect(new Set(numbers.map(({ number }) => number)).size).toBe(1001);
});

it("takes the number from items that nobody numbers here", async () => {
	numbered = false;
	const text = MOTION("M-1");
	await create(await begin([2]), 2, text);
	await write(2, text);
	const { text: written } = await protocolOf(2);
	expect(written).toContain("We agree.");
	expect(written).not.toContain("M-1");
});

it("takes no text, date or key that the page would not send", async () => {
	const batchId = await begin([]);
	await expect(create(batchId, 2, "Text", "2026-02-30")).rejects.toThrow();
	await expect(create(batchId, 2, "x".repeat(350_001))).rejects.toThrow();
	await expect(run("write", { key: "P-1", text: "" })).rejects.toThrow();
});
