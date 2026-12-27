import type { PluginId } from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import type { CsvFile, CsvResult, RowReport } from "./csv-import.ts";
import en from "./messages/en.json" with { type: "json" };

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_people_", Object.keys(en)),
);

/*
 * The CSV import and export over the plugin's own database. Each test uses names of its own, since the
 * registry is one for the file.
 */

const ID = "builtin:people" as PluginId;
const ACTOR = { kind: "user", id: "admin-1" } as const;

const account = (
	id: string,
	name: string,
	email: string,
	username?: string,
) => ({
	id,
	name,
	email,
	locale: "en",
	...(username ? { username } : {}),
});

const database = await useTestDatabase();
let host: TestHost;

beforeAll(async () => {
	host = await createTestHost({
		plugins: [
			{
				manifest: (await import("./manifest.ts")).default,
				server: (await import("./server.ts")).default as never,
				migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
			},
		],
		database: databaseFromEnv(database.env),
		users: [
			account("u-new", "Nora New", "nora@example.org", "nora"),
			account("u-own", "Olaf Own", "olaf@example.org", "olaf"),
			account("u-plain", "Pia Plain", "pia@example.org", "taken"),
			account("u-linked", "Lena Linked", "lena@example.org", "lena"),
			account("u-twin-1", "Twin One", "twin@example.org"),
			account("u-twin-2", "Twin Two", "TWIN@example.org"),
			account("u-near", "Near", "not-nora@example.org"),
		],
	});
	return async () => host.close();
});

async function call<T>(name: string, input: Record<string, unknown>) {
	return (await host
		.db(ID)
		.transaction(async (tx) =>
			host
				.action(ID, name)!
				.def.handler(input as never, { db: tx, actor: ACTOR }),
		)) as T;
}
async function ok<T>(name: string, input: Record<string, unknown>) {
	const result = await call<{ ok: boolean; value: T; error?: string }>(
		name,
		input,
	);
	if (!result.ok) throw new Error(`${name} refused: ${result.error}`);
	return result.value;
}
const person = async (displayName: string, extra: object = {}) =>
	(
		await ok<{ personId: string }>("createPerson", {
			displayName,
			kind: "guest",
			...extra,
		})
	).personId;
const group = async (handle: string, members: object[] = []) => {
	const { groupId } = await ok<{ groupId: string }>("createGroup", {
		handle,
		displayName: `Group ${handle}`,
	});
	await ok("setGroupMembers", { groupId, members });
	return groupId;
};
const card = async (personId: string) => {
	const { details, ...rest } = await call<
		Record<string, unknown> & { details: Record<string, unknown> }
	>("getPerson", { personId });
	return { ...rest, ...details };
};
const membersOf = async (groupId: string) =>
	(
		await call<{
			members: {
				personId: string;
				role: string | null;
				weight: number | null;
			}[];
		}>("getGroup", { groupId })
	).members.map(({ personId, role, weight }) => ({ personId, role, weight }));

const csv = (...lines: string[]) => lines.join("\n");
const send = (action: string, file: CsvFile, text: string) =>
	call<CsvResult>(action, { file, text });

/** The rows' reports without the row number and the label. */
const verdicts = (result: CsvResult) => {
	if (!result.ok) throw new Error(result.error);
	return result.value.rows.map(({ row, label, group: of, ...rest }) => {
		void [row, label, of];
		return rest;
	});
};
/** Imports a file after checking that its preview says the same and writes nothing. */
async function importCsv(file: CsvFile, ...lines: string[]) {
	const text = csv(...lines);
	const before = await dump();
	const preview = await send("previewCsv", file, text);
	expect(await dump()).toEqual(before);
	const result = await send("importCsv", file, text);
	expect(result).toEqual(preview);
	return verdicts(result);
}
/** Every row of the registry. */
const dump = async () => [
	await host.admin.unsafe(
		`SELECT * FROM plugin_builtin_people.person ORDER BY id`,
	),
	await host.admin.unsafe(
		`SELECT * FROM plugin_builtin_people.people_group ORDER BY id`,
	),
	await host.admin.unsafe(
		`SELECT * FROM plugin_builtin_people.people_group_member ORDER BY group_id, person_id`,
	),
];
const named = async (name: string) =>
	(await host.admin.unsafe(
		`SELECT * FROM plugin_builtin_people.person WHERE display_name = $1 ORDER BY id`,
		[name],
	)) as unknown as Record<string, unknown>[];
const error = (reason: string, detail?: string) => ({
	status: "error",
	reason,
	...(detail === undefined ? {} : { detail }),
});
const skip = (reason: string) => ({ status: "skipped", reason });
const unchanged = skip("unchanged");

describe("importing people", () => {
	it("creates guests and contacts, and importing the file again changes nothing", async () => {
		const lines = [
			"handle;name;kind;email;locale;note;reminders",
			"@Fresh-Ann;Fresh Ann;contact;fresh.ann@example.org;de;likes, commas;no",
			";Fresh Bob;;;;;",
			";Fresh Cy;guest;fresh.cy@example.org;;;yes",
		];
		expect(await importCsv("people", ...lines)).toEqual([
			{ status: "create" },
			{ status: "create" },
			{ status: "create" },
		]);
		expect(await named("Fresh Ann")).toMatchObject([
			{
				handle: "fresh-ann",
				kind: "contact",
				email: "fresh.ann@example.org",
				locale: "de",
				note: "likes, commas",
				reminders: false,
				created_by: "admin-1",
			},
		]);
		expect(await named("Fresh Bob")).toMatchObject([
			{ handle: null, kind: "guest", email: null, reminders: true },
		]);
		expect(await importCsv("people", ...lines)).toEqual([
			unchanged,
			unchanged,
			unchanged,
		]);
	});

	it("updates by handle, then email, then name, and an empty cell keeps the value", async () => {
		const byHandle = await person("Up Handle", {
			handle: "up-handle",
			email: "up.handle@example.org",
			note: "keep",
		});
		const byEmail = await person("Up Email", { email: "Up.Email@example.org" });
		const byName = await person("Up Name");
		expect(
			await importCsv(
				"people",
				"handle,name,email,note,locale,reminders",
				"up-handle,Up Renamed,up.new@example.org,,,",
				",,up.email@EXAMPLE.org,added,fr,",
				",Up Name,,,,no",
			),
		).toEqual([
			{ status: "update", changed: ["name", "email"] },
			{ status: "update", changed: ["locale", "note"] },
			{ status: "update", changed: ["reminders"] },
		]);
		expect(await card(byHandle)).toMatchObject({
			displayName: "Up Renamed",
			email: "up.new@example.org",
			note: "keep",
		});
		expect(await card(byEmail)).toMatchObject({
			displayName: "Up Email",
			email: "Up.Email@example.org",
			note: "added",
			locale: "fr",
		});
		expect(await card(byName)).toMatchObject({ reminders: false });
	});

	it("refuses rows it cannot read and imports the others", async () => {
		expect(
			await importCsv(
				"people",
				"handle,name,kind,email,reminders,archived,locale",
				"bad handle,Cell One,,,,,",
				",Cell Two,boss,,,,",
				",Cell Three,,nobody,,,",
				",Cell Four,,,maybe,,",
				",Cell Five,,,constructor,,",
				",Cell Six,,,,perhaps,",
				`,${"x".repeat(201)},,,,,`,
				",Cell Seven,,,,,,extra",
				",,guest,,,,",
				"cell-eight,,,,,,",
				",Cell Nine,,,,yes,",
				",Cell Ten,,,,no,",
			),
		).toEqual([
			error("invalid", "handle"),
			error("invalid", "kind"),
			error("invalid", "email"),
			error("invalid", "reminders"),
			error("invalid", "reminders"),
			error("invalid", "archived"),
			error("too-long", "name"),
			error("overflow"),
			error("no-identity"),
			error("name-missing"),
			skip("archived-in-file"),
			{ status: "create" },
		]);
	});

	it("notices two rows about one person, also a new one", async () => {
		await person("Dup Old", {
			handle: "dup-old",
			email: "dup.old@example.org",
		});
		expect(
			await importCsv(
				"people",
				"handle,name,email",
				"dup-old,,",
				",,dup.old@example.org",
				"dup-new,Dup New,dup.new@example.org",
				",,dup.new@example.org",
				",Dup Plain,",
				",Dup Plain,",
			),
		).toEqual([
			unchanged,
			error("duplicate", "2"),
			{ status: "create" },
			error("duplicate", "4"),
			{ status: "create" },
			error("duplicate", "6"),
		]);
	});

	it("refuses a row whose cells mean different people", async () => {
		await group("mix-group");
		await person("Mix A", { handle: "mix-a", email: "mix.a@example.org" });
		await person("Mix B", { handle: "mix-b", email: "mix.b@example.org" });
		await person("Mix Twin");
		await person("Mix Twin");
		await person("Mix Twin", { kind: "contact" });
		await person("Mix Share 1", { email: "mix.share@example.org" });
		await person("Mix Share 2", { email: "mix.share@example.org" });
		expect(
			await importCsv(
				"people",
				"handle,name,kind,email",
				"mix-group,X,,",
				"mix-other,,,mix.a@example.org",
				"mix-a,,,mix.b@example.org",
				"mix-a,,contact,",
				",Mix Twin,guest,",
				",Mix Twin,contact,",
				",,,mix.share@example.org",
				",Mix Share 2,,mix.share@example.org",
			),
		).toEqual([
			error("group-handle"),
			error("handle-differs", "Mix A"),
			error("email-taken", "Mix B"),
			error("kind-differs", "guest"),
			error("ambiguous-name"),
			unchanged,
			error("ambiguous-email"),
			unchanged,
		]);
	});

	it("creates a member for an account and refuses one without", async () => {
		await person("Holder", { handle: "taken" });
		const linked = await person("Lena Local", { email: "other@example.org" });
		await ok("linkPerson", { personId: linked, userId: "u-linked" });
		expect(
			await importCsv(
				"people",
				"handle,name,kind,email,locale,note,reminders",
				",Pia Plain,member,PIA@example.org,,,",
				"olaf-o,Olaf Other,member,olaf@example.org,de,own,no",
				",,member,nora@example.org,,,",
				",No Mail,member,,,,",
				",No Account,member,none@example.org,,,",
				",Twins,member,twin@example.org,,,",
				",Lena,member,lena@example.org,,,",
			),
		).toEqual([
			{ status: "create" },
			{ status: "create" },
			{ status: "create" },
			error("member-email-missing"),
			error("account-missing"),
			error("account-ambiguous"),
			error("account-linked", "Lena Local"),
		]);
		expect(await named("Olaf Other")).toMatchObject([
			{
				handle: "olaf-o",
				kind: "member",
				user_id: "u-own",
				email: "olaf@example.org",
				locale: "de",
				note: "own",
				reminders: false,
				detached: ["displayName", "locale"],
			},
		]);
		expect(await named("Nora New")).toMatchObject([
			{ handle: "nora", user_id: "u-new", locale: "en", detached: [] },
		]);
		// The username is another person's handle, so the member gets the next one.
		expect(await named("Pia Plain")).toMatchObject([{ handle: "taken-2" }]);
	});

	it("skips archived and forgotten people and does not bring them back", async () => {
		const gone = await person("Gone Gary", {
			handle: "gone-gary",
			email: "gone@example.org",
		});
		await ok("archivePerson", { personId: gone });
		const lost = await person("Lost Lisa", {
			handle: "lost-lisa",
			email: "lost@example.org",
		});
		await ok("forgetPerson", { personId: lost });
		expect(
			await importCsv(
				"people",
				"handle,name,email",
				"gone-gary,Gary,",
				",,gone@example.org",
				"lost-lisa,Lost Lisa,lost@example.org",
				"gary-again,Gary Again,gone@example.org",
			),
		).toEqual([
			skip("archived"),
			skip("archived"),
			skip("forgotten"),
			{ status: "create" },
		]);
		expect(await card(lost)).toMatchObject({ email: null, forgotten: true });
		// The address now belongs to the person in use.
		expect(await importCsv("people", "email", "gone@example.org")).toEqual([
			unchanged,
		]);
	});

	it("applies a row of a merged person to the one they were merged into", async () => {
		const root = await person("Merge Root", { handle: "merge-root" });
		const old = await person("Merge Old", {
			handle: "merge-old",
			email: "merge.old@example.org",
			kind: "contact",
		});
		const older = await person("Merge Older", {
			email: "merge.old@example.org",
		});
		await ok("mergePeople", { fromPersonId: old, intoPersonId: root });
		await ok("mergePeople", { fromPersonId: older, intoPersonId: root });
		// The old list says nothing new.
		const lines = [
			"handle,name,kind,email,reminders",
			"merge-old,Merge Old,contact,merge.old@example.org,yes",
		];
		expect(await importCsv("people", ...lines)).toEqual([unchanged]);
		expect(await importCsv("people", "name,kind", "Merge Old,contact")).toEqual(
			[unchanged],
		);
		// Both merged records lead to the same person, so the address is not ambiguous.
		expect(
			await importCsv("people", "email,note", "merge.old@example.org,new"),
		).toEqual([{ status: "update", changed: ["note"] }]);
		expect(await card(root)).toMatchObject({
			displayName: "Merge Root",
			note: "new",
			email: null,
		});
	});

	it("answers a file it cannot read, and names the ignored columns", async () => {
		for (const file of ["people", "memberships"] as const) {
			for (const action of ["previewCsv", "importCsv"]) {
				expect(await send(action, file, "a,b\nc,d")).toEqual({
					ok: false,
					error: "no-columns",
				});
			}
		}
		const result = await send("previewCsv", "people", "name,shoe\nColumn,42");
		expect(result).toMatchObject({
			ok: true,
			value: {
				ignoredColumns: ["shoe"],
				newGroups: [],
				rows: [{ row: 2, label: "Column", status: "create" }],
			},
		});
	});

	it("labels a row by what it has", async () => {
		const result = await send(
			"previewCsv",
			"people",
			"handle,email,note\nLabel,,\n,label@example.org,\n,,x",
		);
		expect(
			(result as { value: { rows: RowReport[] } }).value.rows.map(
				({ label }) => label,
			),
		).toEqual(["@label", "label@example.org", ""]);
	});

	it("imports nothing when the registry changes under it", async () => {
		// The account's member appears after the plan is made: the insert of the person finds it.
		await host.admin.unsafe(`
			CREATE FUNCTION public.csv_race() RETURNS trigger AS $$
			BEGIN
				IF NEW.user_id = 'u-near' THEN RETURN NULL; END IF;
				RETURN NEW;
			END; $$ LANGUAGE plpgsql;
			CREATE TRIGGER csv_race BEFORE INSERT ON plugin_builtin_people.person
				FOR EACH ROW EXECUTE FUNCTION public.csv_race();
		`);
		const before = await dump();
		const result = await send(
			"importCsv",
			"people",
			"name,kind,email\nRace Guest,guest,\nNear,member,not-nora@example.org",
		);
		await host.admin.unsafe(
			`DROP TRIGGER csv_race ON plugin_builtin_people.person`,
		);
		expect(result).toEqual({ ok: false, error: "conflict" });
		expect(await dump()).toEqual(before);
	});

	it("creates the people of one list once when two imports run at the same time", async () => {
		const text = csv(
			"name,email",
			"Twice One,twice.one@example.org",
			"Twice Two,",
		);
		await Promise.all([
			send("importCsv", "people", text),
			send("importCsv", "people", text),
		]);
		expect(await named("Twice One")).toHaveLength(1);
		expect(await named("Twice Two")).toHaveLength(1);
	});
});

describe("importing memberships", () => {
	it("adds and updates members, creates groups and removes nobody", async () => {
		const [a, b, c] = [
			await person("Mem A", { handle: "mem-a" }),
			await person("Mem B", { email: "mem.b@example.org" }),
			await person("Mem C"),
		];
		const existing = await group("mem-old", [
			{ personId: a, role: "chair", weight: 2 },
			{ personId: c },
		]);
		const lines = [
			"group,group_name,handle,email,name,role,weight",
			"mem-old,Ignored,mem-a,,,,3",
			"mem-old,,,mem.b@example.org,,deputy,",
			"@Mem-New,,mem-a,,,,1",
			"mem-new,Brand New,,,Mem C,minutes,5",
		];
		const preview = await send("previewCsv", "memberships", csv(...lines));
		expect(preview).toMatchObject({
			value: {
				newGroups: ["mem-new"],
				rows: [{ group: "mem-old" }, {}, { group: "mem-new" }, {}],
			},
		});
		expect(await importCsv("memberships", ...lines)).toEqual([
			{ status: "update", changed: ["weight"] },
			{ status: "create" },
			{ status: "create" },
			{ status: "create" },
		]);
		expect(await membersOf(existing)).toEqual([
			{ personId: a, role: "chair", weight: 3 },
			{ personId: c, role: null, weight: null },
			{ personId: b, role: "deputy", weight: null },
		]);
		const [created] = await host.admin.unsafe(
			`SELECT id, display_name FROM plugin_builtin_people.people_group WHERE handle = 'mem-new'`,
		);
		expect(created!.display_name).toBe("Brand New");
		expect(await membersOf(created!.id as string)).toEqual([
			{ personId: a, role: null, weight: null },
			{ personId: c, role: "minutes", weight: 5 },
		]);
		expect(await importCsv("memberships", ...lines)).toEqual([
			unchanged,
			unchanged,
			unchanged,
			unchanged,
		]);
		expect(
			await importCsv(
				"memberships",
				"group,handle,role",
				"mem-old,mem-a,treasurer",
			),
		).toEqual([{ status: "update", changed: ["role"] }]);
	});

	it("refuses or skips rows that name no usable group or person", async () => {
		await person("Ref A", { handle: "ref-a", email: "ref@example.org" });
		await person("Ref Twin");
		await person("Ref Twin");
		const archived = await person("Ref Gone", { handle: "ref-gone" });
		await ok("archivePerson", { personId: archived });
		await group("ref-group");
		const closed = await group("ref-closed");
		await ok("setGroupArchived", { groupId: closed, archived: true });
		expect(
			await importCsv(
				"memberships",
				"group,group_name,handle,name,weight",
				",,ref-a,,",
				"ref-group,,,,",
				"ref-closed,,ref-a,,",
				"ref-a,,ref-a,,",
				"ref-unnamed,,ref-a,,",
				"ref-group,,ref-nobody,,",
				"ref-group,,,Ref Twin,",
				"ref-group,,ref-gone,,",
				"ref-group,,ref-a,,0",
				"ref-group,,ref-a,,1.5",
				"ref-group,,ref-a,,1000001",
				"ref-group,,ref-a,,,x",
				"ref-group,,ref-a,,",
				"ref-group,,,Ref A,",
				"ref-empty,Never Made,ref-nobody,,",
			),
		).toEqual([
			error("group-missing"),
			error("no-identity"),
			skip("group-archived"),
			error("group-is-person", "Ref A"),
			error("group-name-missing"),
			error("person-unknown"),
			error("ambiguous-name"),
			skip("archived"),
			error("invalid", "weight"),
			error("invalid", "weight"),
			error("invalid", "weight"),
			error("overflow"),
			{ status: "create" },
			error("duplicate", "14"),
			error("person-unknown"),
		]);
		expect(
			await host.admin.unsafe(
				`SELECT id FROM plugin_builtin_people.people_group WHERE handle = 'ref-empty'`,
			),
		).toHaveLength(0);
	});

	it("does not take a group's name from a row it refuses", async () => {
		await person("Long A", { handle: "long-a" });
		await person("Long B", { handle: "long-b" });
		expect(
			await importCsv(
				"memberships",
				"group,group_name,handle",
				`long-group,${"x".repeat(201)},long-a`,
				"long-group,,long-b",
			),
		).toEqual([error("too-long", "group_name"), error("group-name-missing")]);
	});

	it("knows a member who was merged since", async () => {
		const root = await person("Mm Root", { handle: "mm-root" });
		const old = await person("Mm Old", { handle: "mm-old" });
		const groupId = await group("mm-group", [
			{ personId: old, role: "first" },
			{ personId: root, role: "second" },
		]);
		await ok("mergePeople", { fromPersonId: old, intoPersonId: root });
		expect(
			await importCsv(
				"memberships",
				"group,handle,role",
				"mm-group,mm-old,first",
			),
		).toEqual([unchanged]);
		expect(
			await importCsv(
				"memberships",
				"group,handle,role",
				"mm-group,mm-old,new",
			),
		).toEqual([{ status: "update", changed: ["role"] }]);
		expect(await membersOf(groupId)).toEqual([
			{ personId: root, role: "new", weight: null },
		]);
	});
});

describe("exporting", () => {
	it("writes files that import without a change", async () => {
		const tricky = await person('=Tricky, "T"', {
			handle: "tricky",
			email: "tricky@example.org",
			note: "+one\r\ntwo; three",
		});
		await group("export-group", [
			{ personId: tricky, role: "@lead", weight: 7 },
		]);
		const people = await call<string>("exportCsv", { file: "people" });
		expect(people).toContain("handle,name,kind,email,locale,note");
		expect(people).toContain("Gone Gary");
		expect(people).not.toContain("Merge Old");
		const again = verdicts(await send("importCsv", "people", people));
		// People who share a name and have no handle or email cannot be told apart.
		const twins = ["ambiguous-name", "ambiguous-email"];
		expect(
			again.filter(({ status, reason }) =>
				status === "error" ? !twins.includes(reason!) : status !== "skipped",
			),
		).toEqual([]);

		const memberships = await call<string>("exportCsv", {
			file: "memberships",
		});
		expect(memberships).toContain(
			`export-group,Group export-group,tricky,tricky@example.org,"'=Tricky, ""T""","'@lead",7`,
		);
		expect(
			verdicts(await send("importCsv", "memberships", memberships)).filter(
				({ status }) => status !== "skipped",
			),
		).toEqual([]);
	});

	it("leaves out forgotten people and archived groups", async () => {
		const keep = await person("Exp Keep", { handle: "exp-keep" });
		const lost = await person("Exp Lost", { handle: "exp-lost" });
		await group("exp-open", [{ personId: keep }, { personId: lost }]);
		const closed = await group("exp-closed", [{ personId: keep }]);
		await ok("setGroupArchived", { groupId: closed, archived: true });
		await ok("forgetPerson", { personId: lost });
		const memberships = await call<string>("exportCsv", {
			file: "memberships",
		});
		expect(memberships).toContain("exp-open,Group exp-open,exp-keep");
		expect(memberships).not.toContain("exp-closed");
		expect(memberships).not.toContain("exp-lost");
		expect(await call<string>("exportCsv", { file: "people" })).not.toContain(
			"exp-lost",
		);
	});

	it("audits imports and exports with counts, not with the file", async () => {
		await send("importCsv", "people", "name,email\nAudit Me,audit@example.org");
		await call("exportCsv", { file: "memberships" });
		const entries = await host.admin.unsafe(
			`SELECT action, data, actor_id FROM plugin_builtin_people._audit WHERE action LIKE 'csv.%' ORDER BY id DESC LIMIT 2`,
		);
		expect(entries).toMatchObject([
			{ action: "csv.exported", data: { file: "memberships" } },
			{
				action: "csv.imported",
				actor_id: "admin-1",
				data: { file: "people", create: 1, update: 0, skipped: 0, error: 0 },
			},
		]);
	});
});
