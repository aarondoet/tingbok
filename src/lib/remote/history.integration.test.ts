/*
 * The history forms: who may name or restore, the redirects after the commit, and the history page's
 * load (the timeline, one version, a diff, and the refusals without internal read).
 */
import * as Y from "@y/y";
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../tests/helpers/remote-functions.ts";
import { load } from "../../routes/(app)/protocols/[slug]/history/+page.server.ts";
import { startBus, stopBus } from "../server/bus/index.ts";
import {
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "../server/db/index.ts";
import { migrateDatabase } from "../server/db/migrate.ts";
import { meetingType, user } from "../server/db/schema/index.ts";
import { replaceAccessLists } from "../server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "../server/permissions/index.ts";
import { createProtocol } from "../server/protocols/create.ts";
import {
	protocolAccessDeps,
	saveAutoVersion,
} from "../server/protocol-access/index.ts";
import { appendUpdateIn } from "../server/collab/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { name, restore } from "./history.remote.ts";
import { noHooks } from "../../../tests/helpers/hooks.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));
vi.mock("../server/jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => null }),
}));
// Only the room refresh is replaced: the append itself is the real one.
const { notifyOpenRooms } = vi.hoisted(() => ({ notifyOpenRooms: vi.fn() }));
vi.mock("../server/collab/index.ts", async (importOriginal) => ({
	...(await importOriginal<typeof import("../server/collab/index.ts")>()),
	notifyOpenRooms,
}));

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

const person = (id: string, userName: string, groups: string[]) => ({
	user: {
		id,
		name: userName,
		email: `${userName.toLowerCase()}@example.org`,
		locale: "en",
		groups: new Set(groups),
	},
	session: { id: `${id.slice(0, -1)}f` },
	i18n: { locale: "en" },
});
const editor = person("00000000-0000-4000-8000-0000000000e1", "Edith", [
	"editors",
]);
const reader = person("00000000-0000-4000-8000-0000000000d1", "Dora", [
	"readers",
]);
const member = person("00000000-0000-4000-8000-0000000000b1", "Max", [
	"member",
]);

let protocolId = "";
let slug = "";
let doneId = "";
let doneSlug = "";

async function newProtocol(typeId: string, date: string) {
	return transaction((tx) =>
		createProtocol(
			tx,
			{ typeId, date: Temporal.PlainDate.from(date), startNow: false },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
}

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	startPermissions(config);
	await db()
		.insert(user)
		.values(
			[editor, reader, member].map(({ user: u }) => ({
				id: u.id,
				name: u.name,
				email: u.email,
				locale: "en",
			})),
		);
	const [type] = await db()
		.insert(meetingType)
		.values({ name: "History board", shortName: "Hboard" })
		.returning({ id: meetingType.id });
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			type!.id,
			{
				public: ["member"],
				internal: ["readers"],
				editorial: ["editors"],
				manage: [],
			},
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	const created = await newProtocol(type!.id, "2026-12-24");
	protocolId = created.id;
	slug = created.slug;
	const done = await newProtocol(type!.id, "2026-12-25");
	doneId = done.id;
	doneSlug = done.slug;
	// raw-sql: freeze one protocol, as publishing would.
	await database.sql`UPDATE protocol SET status = 'published', drafted_at = now(), published_at = now(), published_markdown = 'x', published_markdown_public = 'x' WHERE id = ${doneId}`;
});
afterAll(async () => {
	stopPermissions();
	await stopBus();
	await stopDatabase();
});

async function refusalOf(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (thrown) {
		if (isHttpError(thrown))
			return { status: thrown.status, code: thrown.body.code };
		throw thrown;
	}
	throw new Error("The call was not refused");
}

async function redirectOf(promise: Promise<unknown>): Promise<string> {
	try {
		await promise;
	} catch (thrown) {
		if (isRedirect(thrown)) return thrown.location;
		throw thrown;
	}
	throw new Error("The call did not redirect");
}

/** Appends an edit of the protocol's text as the system. */
async function editText(
	id: string,
	change: (text: { insert(at: number, text: string): void }) => void,
) {
	const { doc } = await (
		await import("../server/protocol-access/index.ts")
	).loadDocument(db(), id);
	const before = Y.encodeStateVector(doc);
	change(doc.get("source") as never);
	await transaction((tx) =>
		appendUpdateIn(tx, id, Y.encodeStateAsUpdate(doc, before), {
			kind: "system",
		}),
	);
}

describe("the name version form", () => {
	it("refuses a reader without edit permission, and an anonymous visitor", async () => {
		const fields = { protocolId, label: "Before" };
		expect(
			await refusalOf(submitForm(name, fields, { locals: reader as never })),
		).toEqual({
			status: 403,
			code: "forbidden",
		});
		expect(await refusalOf(submitForm(name, fields, {}))).toEqual({
			status: 401,
			code: "unauthenticated",
		});
	});

	it("reports an empty name as a field problem", async () => {
		const outcome = await submitForm(
			name,
			{ protocolId, label: "  " },
			{ locals: editor as never },
		);
		expect(outcome.issues?.[0]?.path).toEqual(["label"]);
	});

	it("answers a missing protocol with not found", async () => {
		expect(
			await refusalOf(
				submitForm(
					name,
					{ protocolId: "00000000-0000-4000-8000-000000000000", label: "x" },
					{ locals: editor as never },
				),
			),
		).toEqual({ status: 404, code: "protocol-not-found" });
	});

	it("refuses a published protocol", async () => {
		expect(
			await refusalOf(
				submitForm(
					name,
					{ protocolId: doneId, label: "x" },
					{ locals: editor as never },
				),
			),
		).toEqual({ status: 409, code: "protocol-read-only" });
	});

	it("saves the version and redirects to the timeline", async () => {
		const location = await redirectOf(
			submitForm(
				name,
				{ protocolId, label: " Before the vote " },
				{ locals: editor as never },
			),
		);
		expect(location).toBe(`/protocols/${slug}/history?notice=named`);
		const row = await db().query.documentVersion.findFirst({
			where: { protocolId },
		});
		expect(row).toMatchObject({ kind: "named", label: "Before the vote" });
		expect(row?.createdBy).toBe(editor.user.id);
	});
});

describe("the restore form", () => {
	it("refuses a reader without edit permission", async () => {
		expect(
			await refusalOf(
				submitForm(
					restore,
					{ protocolId, versionId: "00000000-0000-4000-8000-000000000001" },
					{ locals: reader as never },
				),
			),
		).toEqual({ status: 403, code: "forbidden" });
	});

	it("restores the text, redirects, and says so when nothing changed", async () => {
		const named = await db().query.documentVersion.findFirst({
			where: { protocolId },
		});
		const before = (
			await db().query.documentVersion.findMany({ where: { protocolId } })
		).length;
		await editText(protocolId, (text) => text.insert(0, "EDITED\n"));
		const fields = { protocolId, versionId: named!.id };
		notifyOpenRooms.mockClear();
		expect(
			await redirectOf(
				submitForm(restore, fields, { locals: editor as never }),
			),
		).toBe(`/protocols/${slug}/history?notice=restored`);
		expect(
			(await db().query.documentVersion.findMany({ where: { protocolId } }))
				.length,
		).toBe(before + 1);
		// This instance's open rooms are told about the committed restore.
		expect(notifyOpenRooms).toHaveBeenCalledTimes(1);
		expect(notifyOpenRooms).toHaveBeenCalledWith(protocolId);
		expect(
			await redirectOf(
				submitForm(restore, fields, { locals: editor as never }),
			),
		).toBe(`/protocols/${slug}/history?notice=unchanged`);
		expect(notifyOpenRooms).toHaveBeenCalledTimes(1);
	});
});

describe("the history page", () => {
	function loadFor(locals: object, slugValue: string, query = "") {
		return load({
			locals,
			url: new URL(`http://localhost/protocols/${slugValue}/history${query}`),
			params: { slug: slugValue },
		} as never) as Promise<Exclude<Awaited<ReturnType<typeof load>>, void>>;
	}
	const statusOf = async (promise: Promise<unknown>) => {
		try {
			await promise;
		} catch (thrown) {
			if (isHttpError(thrown)) return thrown.status;
			if (isRedirect(thrown)) return thrown.status;
			throw thrown;
		}
		return 200;
	};

	it("sends an anonymous visitor to sign in, refuses a public reader and answers 404 for an unknown slug", async () => {
		expect(await statusOf(loadFor({ i18n: { locale: "en" } }, slug))).toBe(303);
		expect(await statusOf(loadFor(member, slug))).toBe(403);
		expect(await statusOf(loadFor(editor, "nothing-2026-01-01"))).toBe(404);
	});

	it("lists the timeline with the right to edit for an editor, and without it for an internal reader", async () => {
		const asEditor = await loadFor(editor, slug);
		expect(asEditor.canEdit).toBe(true);
		expect(asEditor.versions.length).toBeGreaterThan(0);
		expect(asEditor.notice).toBeUndefined();
		const asReader = await loadFor(reader, slug, "?notice=restored");
		expect(asReader.canEdit).toBe(false);
		expect(asReader.notice).toBe("restored");
		expect(
			(await loadFor(reader, slug, "?notice=bogus")).notice,
		).toBeUndefined();
		expect((await loadFor(editor, doneSlug)).canEdit).toBe(false);
	});

	it("shows one version and the diff of two, and answers 404 for unknown ones", async () => {
		const versions = protocolVersions(
			(await loadFor(editor, slug)) as { versions: { id: string }[] },
		);
		const shown = await loadFor(editor, slug, `?version=${versions[0]}`);
		expect(shown.shown?.markdown).toContain("date:");
		const current = await loadFor(editor, slug, "?version=current");
		expect(current.shown?.version).toBeNull();
		const diff = await loadFor(editor, slug, `?from=${versions[0]}&to=current`);
		expect(diff.diff?.segments.length).toBeGreaterThan(0);
		const missing = "00000000-0000-4000-8000-000000000009";
		expect(await statusOf(loadFor(editor, slug, `?version=${missing}`))).toBe(
			404,
		);
		expect(
			await statusOf(loadFor(editor, slug, `?from=${missing}&to=current`)),
		).toBe(404);
	});

	it("lists the versions an automatic save adds", async () => {
		await editText(protocolId, (text) => text.insert(0, "MORE\n"));
		await saveAutoVersion(db(), protocolId);
		const page = await loadFor(editor, slug);
		expect(page.versions[0]?.kind).toBe("auto");
		expect(protocolAccessDeps().database).toBeDefined();
	});
});

function protocolVersions(page: { versions: { id: string }[] }): string[] {
	return page.versions.map((version) => version.id);
}
