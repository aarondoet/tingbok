/*
 * The export of a person's data (ADR 0075) reads the datasets of every plugin. The person is named in todos,
 * motions, attendance and mails of the public and the internal version; a user who may not read the internal version
 * exports them and finds no marker of an internal scope in any file of the ZIP.
 */
import {
	type PluginId,
	syntaxContributions,
	type SyntaxRoot,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { indexableTree } from "../../src/lib/server/indexer/project.ts";
import { agendaOf } from "#lib/syntax/agenda.ts";
import { parse } from "../../src/lib/syntax/parse.ts";
import { createSyntaxRegistry } from "../../src/lib/syntax/registry.ts";
import { attendance } from "../../src/plugins/builtin/attendance/schema.ts";
import { delivery } from "../../src/plugins/builtin/mail/schema.ts";
import {
	handleClaim,
	person,
} from "../../src/plugins/builtin/people/schema.ts";
import { MOTION_SEQUENCE } from "../../src/plugins/builtin/motions/schema.ts";
import { issueId as issueMotion } from "../../src/plugins/builtin/motions/service.ts";
import { TODO_SEQUENCE } from "../../src/plugins/builtin/todos/schema.ts";
import { issueId as issueTodo } from "../../src/plugins/builtin/todos/service.ts";
import { useLocale } from "../helpers/i18n.ts";
import { issueIds } from "../helpers/issued-ids.ts";
import { useTestDatabase } from "../helpers/postgres.ts";
import { readZip, zipText } from "../helpers/zip.ts";
import { INTERNAL_MARKERS, PUBLIC_MARKER } from "./fixtures.ts";

useLocale("en");
const id = (name: string) => `builtin:${name}` as PluginId;
/** May manage people, but not read the internal version (the testkit grants that to `system` only). */
const MANAGER = { kind: "user", id: "u-manager" } as const;
const SYSTEM = { kind: "system" } as const;

const SOURCE = [
	"## Welcome",
	"",
	`- [ ] ${PUBLIC_MARKER} {#T-1 assignees=ada}`,
	`- [ ] ${INTERNAL_MARKERS.taskLine} {internal #T-2 assignees=ada}`,
	"",
	"```motion",
	"---",
	"id: M-1",
	"proposers: [ada]",
	"---",
	`Buy chairs. ${PUBLIC_MARKER}`,
	"```",
	"",
	'## Salary review {internal title="Personnel matter"}',
	"",
	`- [ ] ${INTERNAL_MARKERS.heading} {#T-3 assignees=ada}`,
].join("\n");

const database = await useTestDatabase();
let host: TestHost;

const load = async (name: string): Promise<TestPlugin> => {
	const folder = join(process.cwd(), "src/plugins/builtin", name);
	const of = (file: string) => pathToFileURL(join(folder, file)).href;
	return {
		manifest: (await import(/* @vite-ignore */ of("manifest.ts"))).default,
		server: (await import(/* @vite-ignore */ of("server.ts"))).default,
		migrations: join(folder, "drizzle"),
	};
};

beforeAll(async () => {
	const plugins = await Promise.all(
		["people", "attendance", "mail", "todos", "motions"].map(load),
	);
	const registry = createSyntaxRegistry(
		plugins.flatMap(({ manifest }) =>
			syntaxContributions(manifest).map((contribution) => ({
				pluginId: manifest.id,
				contribution,
			})),
		),
	);
	const tree = parse(SOURCE, registry.parseOptions);
	const protocol: TestProtocol = {
		id: "p-1",
		slug: "p-1",
		title: "p-1",
		typeId: "board",
		date: "2026-03-02",
		status: "published",
		publicText: "",
		internalText: SOURCE,
		tree: indexableTree(tree, registry) as SyntaxRoot,
		agenda: agendaOf(tree).map(({ position, anchor, title, internal }) => ({
			position,
			anchor,
			title,
			internal,
		})),
	};
	host = await createTestHost({
		plugins,
		database: databaseFromEnv(database.env),
		protocols: [protocol],
		types: [{ id: "board", name: "Board", shortName: "BM" }],
		users: [],
	});
	expect([...host.failures]).toEqual([]);

	const people = host.db(id("people"));
	await people.insert(person).values({
		id: "P-1",
		handle: "ada",
		displayName: "Ada",
		kind: "contact",
		createdBy: "system",
	});
	await people
		.insert(handleClaim)
		.values({ handle: "ada", ownerKind: "person", ownerId: "P-1" });
	// The fixture's typed IDs refer to items the plugins have issued; the compile gives them out in a real protocol.
	await issueIds({
		admin: host.admin,
		sequence: TODO_SEQUENCE,
		ids: ["T-1", "T-2", "T-3"],
		issue: () => host.db(id("todos")).transaction((tx) => issueTodo(tx, "p-1")),
	});
	await issueIds({
		admin: host.admin,
		sequence: MOTION_SEQUENCE,
		ids: ["M-1"],
		issue: () =>
			host.db(id("motions")).transaction((tx) => issueMotion(tx, "p-1")),
	});
	await host
		.db(id("todos"))
		.transaction((tx) =>
			host.hooks.run(
				"protocol.compiled" as never,
				{ protocolId: "p-1", typeId: "board" } as never,
				{ tx },
			),
		);
	await host.deliverEvents();
	await host.db(id("attendance")).delete(attendance);
	await host.db(id("attendance")).insert(attendance).values({
		protocolId: "p-1",
		position: 0,
		personId: "P-1",
		displayName: "Ada",
		role: INTERNAL_MARKERS.listItem,
	});
	const mail = (key: string, access: string, subject: string) => ({
		id: key,
		idempotencyKey: key,
		kind: "publish",
		state: "sent",
		toAddress: "ada@example.org",
		subject,
		bodyText: INTERNAL_MARKERS.child,
		access,
		protocolId: "p-1",
		personId: "P-1",
		createdAt: "2026-03-03T08:00:00.000Z",
		updatedAt: "2026-03-03T08:00:00.000Z",
	});
	await host
		.db(id("mail"))
		.insert(delivery)
		.values([
			mail("d-1", "public", `Published: ${PUBLIC_MARKER}`),
			mail("d-2", "internal", INTERNAL_MARKERS.fence),
		]);
});
afterAll(() => host.close());

async function exported(actor: typeof MANAGER | typeof SYSTEM) {
	const answer = (await host
		.db(id("people"))
		.transaction(async (tx) =>
			host
				.action(id("people"), "exportPerson")!
				.def.handler({ personId: "P-1" } as never, { db: tx, actor }),
		)) as { ok: true; value: { zip: string; internal: number } };
	return {
		internal: answer.value.internal,
		files: await readZip(Buffer.from(answer.value.zip, "base64")),
	};
}

describe("the export of a person's data keeps internal text from whoever may not read it", () => {
	it("holds no internal marker in any file, and counts what is left out", async () => {
		const { files, internal } = await exported(MANAGER);
		expect([...files.keys()].sort()).toEqual([
			"data/builtin.attendance/attendance.json",
			"data/builtin.mail/deliveries.json",
			"data/builtin.motions/motions.json",
			"data/builtin.people/people.json",
			"data/builtin.todos/todos.json",
			"manifest.json",
			"summary.md",
		]);
		for (const [path, bytes] of files) {
			for (const marker of Object.values(INTERNAL_MARKERS)) {
				expect(bytes.toString(), path).not.toContain(marker);
			}
		}
		// Two todos, the role and the subject of a mail; every record is still there.
		expect(internal).toBe(4);
		expect(
			JSON.parse(zipText(files, "data/builtin.todos/todos.json")),
		).toHaveLength(3);
		for (const kind of ["todos", "motions"]) {
			expect(zipText(files, `data/builtin.${kind}/${kind}.json`)).toContain(
				PUBLIC_MARKER,
			);
		}
	});

	it("holds it for a user who may read it, but never the text of a mail", async () => {
		const { files, internal } = await exported(SYSTEM);
		expect(internal).toBe(0);
		const text = [...files.values()].map(String).join("\n");
		const { child, ...others } = INTERNAL_MARKERS;
		for (const marker of Object.values(others)) expect(text).toContain(marker);
		expect(text).not.toContain(child);
	});
});
