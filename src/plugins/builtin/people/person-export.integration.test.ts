/*
 * The export of a person's data: what goes into the ZIP, who is refused, and which language the summary is in. The
 * datasets beside the plugin's own are fakes in the place of core's, so a test decides what they answer.
 */
import type { DatasetDefinition, PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { eq, sql } from "drizzle-orm";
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
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import {
	messageReference,
	sampleMessages,
} from "../../../../tests/helpers/plugin-samples.ts";
import { readZip, zipText } from "../../../../tests/helpers/zip.ts";
import en from "./messages/en.json" with { type: "json" };
import { PAGE_SIZE } from "./person-export.ts";
import {
	handleClaim,
	peopleGroup,
	peopleGroupMember,
	person,
} from "./schema.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_people_", Object.keys(en)),
);

const ID = "builtin:people" as PluginId;
const AT = Temporal.Instant.from("2026-12-01T12:00:00Z");

/** The records of the fake datasets: whose they are. */
let logins: { id: string; user: string }[] = [];
let mentions: { id: string; person: string }[] = [];
/** The ids that vanish between the listing and the export. */
let vanished: string[] = [];

const fake = (
	name: string,
	kind: "user" | "person",
	rows: () => { id: string; owner: string }[],
	extra: Partial<DatasetDefinition> = {},
): DatasetDefinition => ({
	name,
	label: messageReference(`fake_${name}`),
	owners: [kind],
	schemaVersion: 3,
	schema: v.object({ text: v.string() }),
	list: async ({ cursor, limit, owner }) => {
		const all = rows()
			.filter((row) => owner === undefined || row.owner === owner.id)
			.filter((row) => cursor === undefined || row.id > cursor)
			.sort((a, b) => (a.id < b.id ? -1 : 1));
		const refs = all
			.slice(0, limit)
			.map((row) => ({ id: row.id, at: AT, owners: { [kind]: [row.owner] } }));
		return {
			refs,
			...(all.length > limit ? { cursor: refs.at(-1)!.id } : {}),
		};
	},
	export: async (ids) =>
		rows()
			.filter((row) => ids.includes(row.id) && !vanished.includes(row.id))
			.map((row) => ({
				id: row.id,
				at: AT,
				owners: { [kind]: [row.owner] },
				data: { text: `Text of ${row.id}` },
			})),
	...extra,
});
const disclose: NonNullable<DatasetDefinition["disclose"]> = async ({
	data,
}) => ({ data: data as never, others: 1, internal: 2 });

const database = await useTestDatabase();
let host: TestHost;
beforeAll(async () => {
	const account = (id: string, locale: string) => ({
		id,
		name: id,
		email: `${id}@example.org`,
		locale,
	});
	host = await createTestHost({
		plugins: [
			{
				manifest: (await import("./manifest.ts")).default,
				server: (await import("./server.ts")).default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		users: [account("u-ada", "de"), account("u-admin", "fr")],
		coreDatasets: [
			fake(
				"logins",
				"user",
				() => logins.map(({ id, user }) => ({ id, owner: user })),
				{
					disclose,
					summarize: ({ id }, { locale, timeZone }) =>
						`### ${id} in ${locale} at ${timeZone}`,
				},
			),
			// Neither of these has a summary, and the second cannot be disclosed.
			fake(
				"mentions",
				"person",
				() => mentions.map(({ id, person: owner }) => ({ id, owner })),
				{ disclose },
			),
			fake("secrets", "person", () => [{ id: "s-1", owner: "P-1" }]),
			// It belongs to nobody, so it is never asked.
			{
				...fake("settings", "person", () => {
					throw new Error("asked");
				}),
				owners: [],
			},
		],
	});
});
afterAll(() => host.close());

beforeEach(async () => {
	vanished = [];
	logins = [
		{ id: "l-1", user: "u-ada" },
		{ id: "l-2", user: "u-else" },
	];
	mentions = [
		{ id: "m-1", person: "P-1" },
		{ id: "m-2", person: "P-2" },
		{ id: "m-3", person: "P-3" },
	];
	const db = host.db(ID);
	await db.delete(peopleGroupMember);
	await db.delete(peopleGroup);
	await db.delete(handleClaim);
	await db.delete(person);
	const base = { kind: "guest" as const, createdBy: "system" };
	await db.insert(person).values([
		{ ...base, id: "P-1", displayName: "Ada *Example*", note: "Likes tea" },
		// Merged into P-1, with the account it was linked to.
		{
			...base,
			id: "P-2",
			displayName: "A. Example",
			kind: "member",
			userId: "u-ada",
			mergedInto: "P-1",
		},
		{ ...base, id: "P-3", displayName: "Max Other", createdBy: "u-admin" },
		{ ...base, id: "P-4", displayName: "P-4", forgottenAt: AT },
	]);
	await db.insert(peopleGroup).values({
		id: "g-1",
		handle: "board",
		displayName: "Board",
		createdBy: "system",
	});
	await db.insert(peopleGroupMember).values([
		{ groupId: "g-1", personId: "P-1", role: "Chair" },
		{ groupId: "g-1", personId: "P-3", role: "Treasurer" },
	]);
});

type Answer =
	| {
			ok: true;
			value: {
				filename: string;
				zip: string;
				others: number;
				internal: number;
				notIncluded: string[];
			};
	  }
	| { ok: false; error: string };
const run = (
	personId: string,
	actor: { kind: "user" | "system"; id?: string } = {
		kind: "user",
		id: "u-admin",
	},
) =>
	host
		.db(ID)
		.transaction(async (tx) =>
			host
				.action(ID, "exportPerson")!
				.def.handler({ personId } as never, { db: tx, actor }),
		) as Promise<Answer>;
async function exported(...args: Parameters<typeof run>) {
	const answer = await run(...args);
	if (!answer.ok) throw new Error(answer.error);
	const files = await readZip(Buffer.from(answer.value.zip, "base64"));
	return { ...answer.value, files };
}

describe("the export of a person's data", () => {
	it("gathers the records of every id and account of the person, and of nobody else", async () => {
		const { files, ...rest } = await exported("P-1");
		expect(rest).toMatchObject({
			filename: "P-1.zip",
			// Three of the fakes' records, and the other member of the group.
			others: 4,
			internal: 6,
			notIncluded: ["fake_secrets"],
		});
		expect([...files.keys()].sort()).toEqual([
			"data/builtin.people/groups.json",
			"data/builtin.people/people.json",
			"data/core/logins.json",
			"data/core/mentions.json",
			"manifest.json",
			"summary.md",
		]);
		const records = (path: string) =>
			(JSON.parse(zipText(files, path)) as { id: string }[]).map(
				(record) => record.id,
			);
		expect(records("data/core/logins.json")).toEqual(["l-1"]);
		expect(records("data/core/mentions.json")).toEqual(["m-1", "m-2"]);
		expect(records("data/builtin.people/people.json").sort()).toEqual([
			"P-1",
			"P-2",
		]);
		expect(zipText(files, "data/core/logins.json")).not.toContain("summary");
		for (const bytes of files.values()) {
			for (const other of ["P-3", "Max Other", "Treasurer", "u-else", "s-1"]) {
				expect(bytes.toString()).not.toContain(other);
			}
		}
	});

	it("describes itself in a manifest", async () => {
		const { files } = await exported("P-1");
		const manifest = JSON.parse(zipText(files, "manifest.json"));
		expect(manifest).toMatchObject({
			format: "tingbok-person",
			formatVersion: 1,
			personId: "P-1",
			notIncluded: ["core/secrets"],
		});
		expect(() => Temporal.Instant.from(manifest.createdAt)).not.toThrow();
		expect(manifest.datasets).toContainEqual({
			key: "core/mentions",
			schemaVersion: 3,
			path: "data/core/mentions.json",
			records: 2,
			others: 2,
			internal: 4,
		});
	});

	it("writes a summary that names what is left out", async () => {
		const { files } = await exported("P-1");
		const summary = zipText(files, "summary.md");
		expect(summary).toMatch(/^# plugin\\_builtin\\_people\\_export\\_title\n/);
		expect(summary).toContain("## fake\\_logins\n\n### l-1 in de at");
		// A record without a summary of its own is named by its id.
		expect(summary).toContain("## fake\\_mentions\n\n### m-1\n\n### m-2");
		expect(summary).toContain("Likes tea");
		expect(summary).toContain("export\\_others");
		expect(summary).toContain("export\\_internal");
		expect(summary).toContain("- fake\\_secrets");
		expect(summary).toContain("export\\_not\\_covered");
	});

	it("says nothing of what is not there", async () => {
		logins = [];
		mentions = [];
		const { files, ...rest } = await exported("P-3", { kind: "system" });
		// Whoever created the record, and the other member.
		expect(rest).toMatchObject({ others: 2, internal: 0, notIncluded: [] });
		expect(files.has("data/core/logins.json")).toBe(false);
		const summary = zipText(files, "summary.md");
		expect(summary).not.toContain("export\\_internal");
		expect(summary).not.toContain("fake");
		await host.db(ID).delete(peopleGroupMember);
		await host.db(ID).update(person).set({ createdBy: "system" });
		const alone = await exported("P-3", { kind: "system" });
		expect(alone.others).toBe(0);
		expect(zipText(alone.files, "summary.md")).not.toContain("export\\_others");
	});

	it("resolves someone who was merged to who they are now", async () => {
		expect((await exported("P-2")).filename).toBe("P-1.zip");
	});

	it("writes in the person's language, else their account's, else the exporting user's", async () => {
		const db = host.db(ID);
		const localeOf = async (...args: Parameters<typeof run>) =>
			/ in (\S+) at/.exec(
				zipText((await exported(...args)).files, "summary.md"),
			)![1];
		expect(await localeOf("P-1")).toBe("de");
		await db.update(person).set({ locale: "nl" }).where(eq(person.id, "P-1"));
		expect(await localeOf("P-1")).toBe("nl");
		// An account the directory does not know any more has no language.
		await db.update(person).set({ locale: null }).where(eq(person.id, "P-1"));
		await db
			.update(person)
			.set({ userId: "u-else" })
			.where(eq(person.id, "P-2"));
		expect(await localeOf("P-1")).toBe("fr");
		expect(await localeOf("P-1", { kind: "system" })).toBe("en");
	});

	it("reads long lists page by page, and leaves out what vanished meanwhile", async () => {
		const count = PAGE_SIZE + 5;
		mentions = Array.from({ length: count }, (_, index) => ({
			id: `m-${String(index).padStart(4, "0")}`,
			person: "P-1",
		}));
		vanished = ["l-1"];
		const { files } = await exported("P-1");
		expect(JSON.parse(zipText(files, "data/core/mentions.json"))).toHaveLength(
			count,
		);
		expect(files.has("data/core/logins.json")).toBe(false);
	});

	it("refuses someone unknown and someone forgotten", async () => {
		expect(await run("P-99")).toEqual({ ok: false, error: "not-found" });
		expect(await run("P-4")).toEqual({ ok: false, error: "forgotten" });
	});

	it("runs once at a time on all instances", async () => {
		await host.db(ID).transaction(async (tx) => {
			// raw-sql: the lock another instance holds while it exports.
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext('builtin:people/person-export'))`,
			);
			expect(await run("P-1")).toEqual({ ok: false, error: "export-busy" });
		});
		expect(await run("P-1")).toMatchObject({ ok: true });
	});
});
