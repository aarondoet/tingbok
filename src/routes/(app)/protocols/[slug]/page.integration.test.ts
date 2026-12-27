vi.mock("../../../../lib/server/jobs/index.ts", () => ({
	jobs: () => ({ enqueue: async () => "job" }),
}));
import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { startBus, stopBus } from "#lib/server/bus/index.ts";
import {
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "#lib/server/db/index.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { meetingType, protocol, user } from "#lib/server/db/schema/index.ts";
import { eq } from "drizzle-orm";
import { createProtocol } from "#lib/server/protocols/create.ts";
import { replaceAccessLists } from "#lib/server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { Temporal } from "#lib/time/temporal.ts";
import { hookEngine } from "#lib/plugin-runtime/instance.ts";
import { load } from "./+page.server.ts";
import { noHooks } from "../../../../../tests/helpers/hooks.ts";

vi.mock(
	"$app/server",
	() => import("../../../../../tests/helpers/app-server.ts"),
);

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
vi.mock("#lib/server/startup.ts", () => ({
	config: () => ({ seoNoindex: undefined }),
}));
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

const editor = {
	user: {
		id: "00000000-0000-4000-8000-0000000000e1",
		name: "Edith",
		email: "edith@example.org",
		locale: "en",
		groups: new Set(["editors"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000e2" },
	i18n: { locale: "en" },
};
const member = {
	user: {
		id: "00000000-0000-4000-8000-0000000000b1",
		name: "Max",
		email: "max@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000b2" },
	i18n: { locale: "en" },
};

let slug = "";

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	startPermissions(config);
	await db()
		.insert(user)
		.values([
			{
				id: editor.user.id,
				name: "Edith",
				email: "edith@example.org",
				locale: "en",
			},
			{
				id: member.user.id,
				name: "Max",
				email: "max@example.org",
				locale: "en",
			},
		]);
	const [type] = await db()
		.insert(meetingType)
		.values({
			name: "Page board",
			shortName: "Pboard",
			agendaStart: [{ title: "Welcome" }],
			agendaEnd: [{ title: "Close" }],
		})
		.returning({ id: meetingType.id });
	// Readable by the public, editable by `editors` (who also read internal parts).
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			type!.id,
			{ public: [], internal: [], editorial: ["editors"], manage: ["editors"] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	const created = await transaction((tx) =>
		createProtocol(
			tx,
			{
				typeId: type!.id,
				date: Temporal.PlainDate.from("2026-12-24"),
				startNow: false,
			},
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
	slug = created!.slug;
});
afterAll(async () => {
	stopPermissions();
	await stopBus();
	await stopDatabase();
});

/** The page's data: the load returns nothing for a redirect, and throws for a refusal. */
type PageData = Exclude<Awaited<ReturnType<typeof load>>, void>;

function loadFor(locals: object, slugValue: string, query = "") {
	return load({
		locals,
		url: new URL(`http://localhost/protocols/${slugValue}${query}`),
		params: { slug: slugValue },
	} as never) as Promise<PageData>;
}

describe("the protocol page", () => {
	it("sends an anonymous visitor to sign in", async () => {
		try {
			await loadFor({ i18n: { locale: "en" } }, slug);
			throw new Error("not redirected");
		} catch (thrown) {
			expect(isRedirect(thrown)).toBe(true);
		}
	});

	it("answers 404 for an unknown slug", async () => {
		try {
			await loadFor(editor, "nothing-2026-01-01");
			throw new Error("not refused");
		} catch (thrown) {
			expect(isHttpError(thrown, 404)).toBe(true);
		}
	});

	it("answers a member without read permission with the same 404", async () => {
		// The protocol is readable by the public list only through `core:protocol.read`, which the type
		// grants to everyone signed in; a reader with no read permission sees nothing, so use a closed type.
		const [closed] = await db()
			.insert(meetingType)
			.values({ name: "Closed page", shortName: "Cpage" })
			.returning({ id: meetingType.id });
		await transaction((tx) =>
			replaceAccessLists(
				tx,
				closed!.id,
				{ public: ["chair"], internal: [], editorial: [], manage: [] },
				{ hooks: noHooks, actor: { kind: "system" } },
			),
		);
		const hidden = await transaction((tx) =>
			createProtocol(
				tx,
				{
					typeId: closed!.id,
					date: Temporal.PlainDate.from("2026-12-24"),
					startNow: false,
				},
				{ hooks: noHooks, actor: { kind: "system" } },
			),
		);
		try {
			await loadFor(member, hidden!.slug);
			throw new Error("not refused");
		} catch (thrown) {
			expect(isHttpError(thrown, 404)).toBe(true);
		}
	});

	it("gives the people directory to those who may edit, and never to other readers", async () => {
		const { run } = hookEngine.core;
		const ada = { name: "Ada Directory" };
		const answering = vi
			.spyOn(hookEngine.core, "run")
			.mockImplementation(((point: never, payload: never, options: never) =>
				point === "lint.directory"
					? Promise.resolve([[ada]])
					: run(point, payload, options)) as never);
		try {
			expect((await loadFor(editor, slug)).directory).toEqual([ada]);
			const read = await loadFor(member, slug);
			expect(read.directory).toEqual([]);
			expect(JSON.stringify(read)).not.toContain("Ada Directory");
		} finally {
			answering.mockRestore();
		}
	});

	it("shows an editor the internal version with the editors and the planned agenda", async () => {
		const data = await loadFor(editor, slug);
		expect(data).toMatchObject({
			typeName: "Page board",
			date: "2026-12-24",
			status: "planned",
			planned: true,
			canInternal: true,
			canEdit: true,
			showPublic: false,
			openEditors: true,
			timeZone: expect.any(String),
			actions: ["start"],
			textChanged: false,
		});
		// Agenda items of a planned protocol start collapsed.
		const sections = data.outline.filter(
			(item: { kind: string }) => item.kind === "section",
		);
		expect(
			sections.map((item: { kind: string; open?: boolean }) =>
				item.kind === "section" ? item.open : null,
			),
		).toEqual([false, false]);
	});

	it("reads a published protocol from its frozen text, read-only, with no editors", async () => {
		const pboard = await db().query.meetingType.findFirst({
			where: { shortName: "Pboard" },
		});
		const made = await transaction((tx) =>
			createProtocol(
				tx,
				{
					typeId: pboard!.id,
					date: Temporal.PlainDate.from("2026-12-25"),
					startNow: false,
				},
				{ hooks: noHooks, actor: { kind: "system" } },
			),
		);
		await db()
			.update(protocol)
			.set({
				status: "published",
				draftedAt: Temporal.Instant.from("2026-12-25T10:00:00Z"),
				publishedAt: Temporal.Instant.from("2026-12-25T11:00:00Z"),
				publishedMarkdown: "## Frozen\n\nInternal words\n",
				publishedMarkdownPublic: "## Frozen\n\nPublic words\n",
			})
			.where(eq(protocol.id, made!.id));
		const data = await loadFor(editor, made!.slug);
		// The editor still holds the editing right, for what plugins do below the read-only view.
		expect(data).toMatchObject({
			status: "published",
			canEdit: false,
			isEditor: true,
			canDelete: true,
			openEditors: false,
			badges: [],
		});
		expect(JSON.stringify(data.outline)).toContain("Internal words");
	});

	it("gives a reader without internal access the public text and none of the editors' lint data", async () => {
		const pboard = await db().query.meetingType.findFirst({
			where: { shortName: "Pboard" },
		});
		const made = await transaction((tx) =>
			createProtocol(
				tx,
				{
					typeId: pboard!.id,
					date: Temporal.PlainDate.from("2026-12-26"),
					startNow: false,
				},
				{ hooks: noHooks, actor: { kind: "system" } },
			),
		);
		await db()
			.update(protocol)
			.set({
				status: "published",
				draftedAt: Temporal.Instant.from("2026-12-26T10:00:00Z"),
				publishedAt: Temporal.Instant.from("2026-12-26T11:00:00Z"),
				publishedMarkdown: "## Frozen\n\nInternal words\n",
				publishedMarkdownPublic: "## Frozen\n\nPublic words\n",
			})
			.where(eq(protocol.id, made!.id));
		const data = await loadFor(member, made!.slug);
		expect(data).toMatchObject({
			canInternal: false,
			canDelete: false,
			canEdit: false,
			pluginRules: { settings: {} },
			actions: [],
		});
		const payload = JSON.stringify(data);
		expect(payload).toContain("Public words");
		expect(payload).not.toContain("Internal words");
	});

	it("shows the public version when asked for it", async () => {
		const data = await loadFor(editor, slug, "?version=public");
		expect(data.showPublic).toBe(true);
	});

	it("passes an agenda lock to the page, and tells whether the reader may override it", async () => {
		const locked = Temporal.Instant.from("2026-12-20T09:00:00Z");
		await db()
			.update(protocol)
			.set({ agendaLockedAt: locked })
			.where(eq(protocol.slug, slug));
		const data = await loadFor(editor, slug);
		expect(data.agendaLockedAt?.toString()).toBe(locked.toString());
		// The editors group holds the manage level, which carries the override.
		expect(data.canOverrideAgenda).toBe(true);
		await db()
			.update(protocol)
			.set({ agendaLockedAt: null })
			.where(eq(protocol.slug, slug));
		expect((await loadFor(editor, slug)).agendaLockedAt).toBeNull();
	});

	it("offers a draft's actions and flags text that changed since the last compile", async () => {
		const pboard = await db().query.meetingType.findFirst({
			where: { shortName: "Pboard" },
		});
		const made = await transaction((tx) =>
			createProtocol(
				tx,
				{
					typeId: pboard!.id,
					date: Temporal.PlainDate.from("2026-12-26"),
					startNow: true,
				},
				{ hooks: noHooks, actor: { kind: "system" } },
			),
		);
		const drafted = Temporal.Instant.from("2026-12-01T10:00:00Z");
		await db()
			.update(protocol)
			.set({ status: "draft", draftedAt: drafted, compiledUpToId: null })
			.where(eq(protocol.id, made.id));
		const never = await loadFor(editor, made.slug);
		expect(never).toMatchObject({
			actions: ["compile", "reopen"],
			textChanged: true,
			compiledAt: null,
		});
		expect(never.draftedAt?.toString()).toBe(drafted.toString());
		const newest = await db().query.documentUpdate.findFirst({
			columns: { id: true },
			where: { protocolId: made.id },
			orderBy: { id: "desc" },
		});
		await db()
			.update(protocol)
			.set({ compiledUpToId: newest!.id })
			.where(eq(protocol.id, made.id));
		expect((await loadFor(editor, made.slug)).textChanged).toBe(false);
		expect((await loadFor(member, made.slug)).actions).toEqual([]);
	});

	it("offers publishing to a draft's editors and unpublishing to a published one, with the effective indexing", async () => {
		const pboard = await db().query.meetingType.findFirst({
			where: { shortName: "Pboard" },
		});
		const made = await transaction((tx) =>
			createProtocol(
				tx,
				{
					typeId: pboard!.id,
					date: Temporal.PlainDate.from("2026-12-27"),
					startNow: true,
				},
				{ hooks: noHooks, actor: { kind: "system" } },
			),
		);
		const set = (values: Partial<typeof protocol.$inferInsert>) =>
			db().update(protocol).set(values).where(eq(protocol.id, made.id));
		await set({
			status: "draft",
			draftedAt: Temporal.Instant.from("2026-12-01T10:00:00Z"),
		});
		expect(await loadFor(editor, made.slug)).toMatchObject({
			canPublish: true,
			canUnpublish: false,
			indexing: "index",
		});
		expect(await loadFor(member, made.slug)).toMatchObject({
			canPublish: false,
		});
		// The protocol's own setting wins, then its type's.
		await set({ indexing: "noindex" });
		expect(await loadFor(editor, made.slug)).toMatchObject({
			indexing: "noindex",
			indexingSource: "protocol",
			ownIndexing: "noindex",
			canIndexing: true,
		});
		expect((await loadFor(member, made.slug)).canIndexing).toBe(false);
		await set({ indexing: "inherit" });
		await db()
			.update(meetingType)
			.set({ indexing: "noindex" })
			.where(eq(meetingType.id, pboard!.id));
		expect((await loadFor(editor, made.slug)).indexing).toBe("noindex");
		await db()
			.update(meetingType)
			.set({ indexing: "inherit" })
			.where(eq(meetingType.id, pboard!.id));
		await set({
			status: "published",
			publishedAt: Temporal.Instant.from("2026-12-27T11:00:00Z"),
			publishedMarkdown: "## A\n",
			publishedMarkdownPublic: "## A\n",
		});
		expect(await loadFor(editor, made.slug)).toMatchObject({
			canPublish: false,
			canUnpublish: true,
		});
	});
});
