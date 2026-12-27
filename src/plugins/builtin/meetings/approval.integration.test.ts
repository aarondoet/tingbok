import {
	AccessDenied,
	ActionAbort,
	definePlugin,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
	type TestProtocol,
} from "@tingbok/plugin-sdk/testing";
import * as v from "valibot";
import { fileURLToPath } from "node:url";
import {
	afterAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
	onTestFinished,
} from "vitest";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import type { MotionDecision } from "../motions/types.ts";
import en from "./messages/en.json" with { type: "json" };
import manifest from "./manifest.ts";
import server from "./server.ts";
import { textHash } from "./approval.ts";
import type { ApprovalRequest, MeetingsExports } from "./types.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_meetings_", Object.keys(en)),
);

const MEETINGS = "builtin:meetings" as PluginId;
const MOTIONS = "builtin:motions" as PluginId;
const BOARD = "type-board";
const CLUB = "type-club";
const EDITOR = { kind: "user", id: "u-editor" } as const;
const TX = {} as never;

const made = (
	id: string,
	date: string,
	over: Partial<TestProtocol> = {},
): TestProtocol => ({
	id,
	slug: id,
	typeId: BOARD,
	date,
	status: "published",
	publicText: `## Minutes of ${id}\n`,
	internalText: `## Minutes of ${id}\n`,
	...over,
});

/** The approved protocol and the protocols around it. */
const MINUTES = made("p-minutes", "2027-01-05");
const NEXT = made("p-next", "2027-02-02", { status: "draft" });
const LATER = made("p-later", "2027-03-02", { title: "Spring meeting" });
const EARLIER = made("p-earlier", "2026-12-01");
const PLANNED = made("p-planned", "2027-04-06", { status: "planned" });
const OTHER_TYPE = made("p-club", "2027-02-10", { typeId: CLUB });
const DRAFT = made("p-draft", "2027-01-12", { status: "draft" });
const SECOND = made("p-second", "2027-01-19");
/** A protocol whose text disappears while its approval motion is open. */
const GONE = made("p-gone", "2027-01-26");
const protocols = [
	MINUTES,
	NEXT,
	LATER,
	EARLIER,
	PLANNED,
	OTHER_TYPE,
	DRAFT,
	SECOND,
	GONE,
];

/** The fake motions plugin: decisions the test sets, and its `motion.changed` event emitted on demand. */
const decisions = new Map<string, MotionDecision>();
const motionMessages = sampleMessages("plugin_builtin_motions_", [
	"title",
	"description",
]);
let emitChanged: (ids: string[]) => Promise<void>;
let emitDeleted: (id: string) => Promise<void>;
const fakeMotions: TestPlugin = {
	manifest: definePlugin({
		id: MOTIONS,
		version: "0.7.0",
		apiVersion: "^0.0.0",
		title: motionMessages.m.title as never,
		description: motionMessages.m.description as never,
	}),
	server: {
		actions: {},
		setup: (ctx: {
			db: { transaction: (fn: (tx: never) => Promise<void>) => Promise<void> };
			events: {
				define: (
					name: string,
					schema: unknown,
				) => { emit: (tx: never, payload: unknown) => Promise<void> };
			};
		}) => {
			const changed = ctx.events.define(
				"motion.changed",
				v.object({ motionIds: v.array(v.string()) }),
			);
			const deleted = ctx.events.define(
				"motion.deleted",
				v.object({ motionId: v.string() }),
			);
			emitChanged = (motionIds) =>
				ctx.db.transaction((tx) => changed.emit(tx, { motionIds }));
			emitDeleted = (motionId) =>
				ctx.db.transaction((tx) => deleted.emit(tx, { motionId }));
			return {
				decisionOf: async (motionId: string) => decisions.get(motionId),
				motionsOfType: async ({ typeId }: { typeId: string }) =>
					typeId === BOARD
						? [
								{ motionId: "M-7", createdOn: "2027-02-02" },
								{ motionId: "M-8", createdOn: "2027-02-02" },
							]
						: [],
			};
		},
	} as never,
};

/** A plugin that may object to approvals: what it was asked, and whether it objects. */
const objector = { asked: [] as ApprovalRequest[], objects: false };
const fakeObjector: TestPlugin = {
	manifest: definePlugin({
		id: "acme:objector" as PluginId,
		version: "1.0.0",
		apiVersion: "^0.0.0",
		title: motionMessages.m.title as never,
		description: motionMessages.m.description as never,
		dependencies: { required: { [MEETINGS]: "*" } },
	}),
	server: {
		actions: {},
		setup: (ctx: ServerContext) => {
			ctx.hooks.collect(
				"builtin:meetings/protocol.before-approve",
				(request) => {
					objector.asked.push(request);
					return objector.objects
						? { reason: motionMessages.m.description as never }
						: undefined;
				},
			);
		},
	} as never,
};

const board = {
	id: BOARD,
	name: "Board",
	shortName: "Board",
	anonymousRead: false,
};
const database = await useTestDatabase();
const host: TestHost = await createTestHost({
	plugins: [
		fakeMotions,
		{
			manifest,
			server: server as never,
			migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
		},
		fakeObjector,
	],
	database: databaseFromEnv(database.env),
	protocols,
	types: [board, { id: CLUB, name: "Club", shortName: "Club" }],
});
afterAll(() => host.close());

type Approval = {
	state: string;
	date?: string;
	approvingProtocolId?: string;
	reference?: string;
	motionId?: string;
	stale?: boolean;
};

async function call<T>(
	name: string,
	input: Record<string, unknown>,
	actor: { kind: string; id?: string } = EDITOR,
): Promise<T> {
	const action = host.action(MEETINGS, name)!;
	return (await host
		.db(MEETINGS)
		.transaction(async (tx) =>
			action.def.handler(input as never, { db: tx, actor } as never),
		)) as T;
}
const set = (input: Record<string, unknown>) =>
	call<Approval>("setApproval", { protocolId: MINUTES.id, ...input });
const form = (protocolId = MINUTES.id) =>
	call<{
		published: boolean;
		minDate: string;
		approval: Approval;
		protocols: { protocolId: string; date: string; title?: string }[];
		motions?: { motionId: string; createdOn: string }[];
		refusal?: string;
	}>("approvalForm", { protocolId });

/** The action refused with the plugin's `approval_error_<reason>` message. */
async function expectRefused(promise: Promise<unknown>, reason: string) {
	const error = await promise.then(
		() => undefined,
		(thrown: unknown) => thrown,
	);
	expect(error).toBeInstanceOf(ActionAbort);
	expect((error as ActionAbort).reason.key).toBe(
		`plugin_builtin_meetings_approval_error_${reason}`,
	);
}

/** The badges the plugin answers for a protocol. */
const badges = (protocolId = MINUTES.id) =>
	host.hooks.core.run("protocol.badges", {
		protocolId,
		typeId: BOARD,
		actor: { kind: "anonymous" },
	}) as Promise<unknown[]>;

const fire = async (point: string, protocolId: string) => {
	await host.hooks.core.run(
		point as never,
		{ protocolId, typeId: BOARD } as never,
		{ tx: TX },
	);
	await host.deliverEvents();
};

/** The plugin's own events and audit entries since the last call. */
let seenEvents = 0;
let seenAudit = 0;
async function events() {
	// raw-sql: the plugin's own outbox, read as the migrating login.
	const rows =
		await host.admin`SELECT payload FROM plugin_builtin_meetings._outbox WHERE name = 'builtin:meetings/protocol.approval-changed' ORDER BY id`;
	const fresh = rows.slice(seenEvents).map((row) => row.payload);
	seenEvents = rows.length;
	return fresh;
}
async function audit() {
	// raw-sql: the plugin's own audit log, read as the migrating login.
	const rows =
		await host.admin`SELECT action, subject, data, actor_kind FROM plugin_builtin_meetings._audit ORDER BY id`;
	const fresh = rows.slice(seenAudit).map((row) => ({ ...row }));
	seenAudit = rows.length;
	return fresh;
}

beforeEach(async () => {
	await set({ kind: "none" });
	await call("setApproval", { protocolId: SECOND.id, kind: "none" });
	decisions.clear();
	objector.asked = [];
	objector.objects = false;
	MINUTES.publicText = "## Minutes of p-minutes\n";
	MINUTES.status = "published";
	await events();
	await audit();
});

describe("the approval panel", () => {
	it("offers the later protocols of the type the editor may read and the motions raised since", async () => {
		expect(await form()).toEqual({
			published: true,
			minDate: "2027-01-05",
			approval: { state: "unapproved" },
			protocols: [
				{ protocolId: "p-draft", date: "2027-01-12" },
				{ protocolId: "p-second", date: "2027-01-19" },
				{ protocolId: "p-gone", date: "2027-01-26" },
				{ protocolId: "p-next", date: "2027-02-02" },
				{ protocolId: "p-later", date: "2027-03-02", title: "Spring meeting" },
			],
			motions: [
				{ motionId: "M-7", createdOn: "2027-02-02" },
				{ motionId: "M-8", createdOn: "2027-02-02" },
			],
		});
		expect((await form(DRAFT.id)).published).toBe(false);
	});
});

describe("setting the approval by hand", () => {
	it("approves on a date at a later protocol, audits it and announces it", async () => {
		expect(
			await set({
				kind: "meeting",
				date: "2027-02-02",
				approvingProtocolId: NEXT.id,
			}),
		).toEqual({
			state: "approved",
			date: "2027-02-02",
			approvingProtocolId: NEXT.id,
			stale: false,
		});
		expect(await events()).toEqual([
			{
				protocolId: MINUTES.id,
				state: "approved",
				date: "2027-02-02",
				approvingProtocolId: NEXT.id,
			},
		]);
		expect(await audit()).toEqual([
			{
				action: "approval.changed",
				subject: MINUTES.id,
				data: {
					state: "approved",
					date: "2027-02-02",
					approvingProtocolId: NEXT.id,
					stale: false,
				},
				actor_kind: "user",
			},
		]);
		expect((await form()).approval.state).toBe("approved");
	});

	it("approves on a date without a protocol, and changes nothing when set again", async () => {
		await set({ kind: "meeting", date: "2027-01-05" });
		await events();
		await audit();
		await set({ kind: "meeting", date: "2027-01-05" });
		expect(await events()).toEqual([]);
		expect(await audit()).toEqual([]);
	});

	it("approves by circulation with a reference that the badge never shows", async () => {
		expect(
			await set({ kind: "circulation", reference: "Mail vote of 3 March" }),
		).toEqual({
			state: "circulation",
			reference: "Mail vote of 3 March",
			stale: false,
		});
		expect(await events()).toEqual([
			{ protocolId: MINUTES.id, state: "circulation" },
		]);
		const [badge] = (await badges()).flat() as Record<string, unknown>[];
		expect(badge).toEqual({
			label: "plugin_builtin_meetings_approval_badge_circulation",
			tone: "success",
		});
		// Another reference is audited but announces nothing new.
		await audit();
		await set({ kind: "circulation" });
		expect(await events()).toEqual([]);
		expect(await audit()).toHaveLength(1);
	});

	it("clears the approval", async () => {
		await set({ kind: "meeting", date: "2027-02-02" });
		await events();
		expect(await set({ kind: "none" })).toEqual({ state: "unapproved" });
		expect(await events()).toEqual([
			{ protocolId: MINUTES.id, state: "unapproved" },
		]);
	});

	it.each<[string, Record<string, unknown>, string, string?]>([
		[
			"a protocol that is not published",
			{ kind: "none" },
			"not_published",
			DRAFT.id,
		],
		[
			"a date before the meeting",
			{ kind: "meeting", date: "2027-01-04" },
			"date_before",
		],
		[
			"an earlier protocol",
			{ kind: "meeting", date: "2027-02-02", approvingProtocolId: EARLIER.id },
			"protocol",
		],
		[
			"a planned protocol",
			{ kind: "meeting", date: "2027-02-02", approvingProtocolId: PLANNED.id },
			"protocol",
		],
		[
			"a protocol of another type",
			{
				kind: "meeting",
				date: "2027-02-02",
				approvingProtocolId: OTHER_TYPE.id,
			},
			"protocol",
		],
		[
			"the protocol itself",
			{ kind: "meeting", date: "2027-02-02", approvingProtocolId: MINUTES.id },
			"protocol",
		],
		[
			"an unknown protocol",
			{ kind: "meeting", date: "2027-02-02", approvingProtocolId: "p-nope" },
			"protocol",
		],
		[
			"a motion the type did not raise",
			{ kind: "motion", motionId: "M-99" },
			"motion",
		],
	])("refuses %s", async (_name, change, reason, protocolId = MINUTES.id) => {
		await expectRefused(call("setApproval", { protocolId, ...change }), reason);
	});

	it("refuses a protocol the editor may not read", async () => {
		// Visitors read the published minutes, and not the draft that approves them.
		board.anonymousRead = true;
		onTestFinished(() => void (board.anonymousRead = false));
		const refused = call(
			"setApproval",
			{
				protocolId: MINUTES.id,
				kind: "meeting",
				date: "2027-02-02",
				approvingProtocolId: NEXT.id,
			},
			{ kind: "anonymous" },
		);
		await expectRefused(refused, "protocol");
		const { protocols: offered } = await call<{
			protocols: { protocolId: string }[];
		}>("approvalForm", { protocolId: MINUTES.id }, { kind: "anonymous" });
		const ids = offered.map(({ protocolId }) => protocolId);
		expect(ids).toContain(LATER.id);
		expect(ids).not.toContain(NEXT.id);
	});
});

describe("the approval motion", () => {
	it("follows the motion: undecided, accepted at its protocol, declined, deleted", async () => {
		expect(await set({ kind: "motion", motionId: "M-7" })).toEqual({
			state: "unapproved",
			motionId: "M-7",
		});
		// Linking an undecided motion is audited; the state announced stays unapproved.
		expect(await events()).toEqual([]);
		expect(await audit()).toHaveLength(1);

		decisions.set("M-7", {
			status: "accepted",
			protocolId: NEXT.id,
			date: "2027-02-02",
		});
		await emitChanged(["M-7", "M-other"]);
		await host.deliverEvents();
		expect((await form()).approval).toEqual({
			state: "approved",
			date: "2027-02-02",
			approvingProtocolId: NEXT.id,
			motionId: "M-7",
			stale: false,
		});
		expect(await events()).toEqual([
			{
				protocolId: MINUTES.id,
				state: "approved",
				date: "2027-02-02",
				approvingProtocolId: NEXT.id,
			},
		]);
		expect((await audit())[0]).toMatchObject({ actor_kind: null });

		// The same decision again keeps the approval as it is, staleness included.
		MINUTES.publicText = "## Changed\n";
		await fire("protocol.publish", MINUTES.id);
		await events();
		await emitChanged(["M-7"]);
		await host.deliverEvents();
		expect((await form()).approval).toMatchObject({ stale: true });
		expect(await events()).toEqual([]);

		decisions.set("M-7", {
			status: "declined",
			protocolId: LATER.id,
			date: "2027-03-02",
		});
		await emitChanged(["M-7"]);
		await host.deliverEvents();
		expect((await form()).approval).toEqual({
			state: "unapproved",
			motionId: "M-7",
		});
		expect(await events()).toEqual([
			{ protocolId: MINUTES.id, state: "unapproved" },
		]);

		decisions.set("M-7", {
			status: "accepted",
			protocolId: LATER.id,
			date: "2027-03-02",
		});
		await emitChanged(["M-7"]);
		await host.deliverEvents();
		expect((await form()).approval).toMatchObject({
			state: "approved",
			date: "2027-03-02",
		});
		decisions.delete("M-7");
		await emitDeleted("M-7");
		await host.deliverEvents();
		expect((await form()).approval).toEqual({
			state: "unapproved",
			motionId: "M-7",
		});
	});

	it("approves at once when the linked motion is already accepted, and a manual approval removes the link", async () => {
		decisions.set("M-8", {
			status: "accepted",
			protocolId: NEXT.id,
			date: "2027-02-02",
		});
		expect(await set({ kind: "motion", motionId: "M-8" })).toMatchObject({
			state: "approved",
			motionId: "M-8",
		});
		expect(await set({ kind: "circulation" })).toEqual({
			state: "circulation",
			stale: false,
		});
		decisions.set("M-8", {
			status: "declined",
			protocolId: NEXT.id,
			date: "2027-02-02",
		});
		await emitChanged(["M-8"]);
		await host.deliverEvents();
		expect((await form()).approval.state).toBe("circulation");
	});
});

describe("a plugin that objects to an approval", () => {
	const REASON = "plugin_builtin_motions_description";
	const objected = async (promise: Promise<unknown>) => {
		const error = await promise.catch((thrown: unknown) => thrown);
		expect(error).toBeInstanceOf(ActionAbort);
		expect((error as ActionAbort).reason.key).toBe(REASON);
	};

	it("is asked about each new approval, and not about clearing one or setting the same again", async () => {
		await set({
			kind: "meeting",
			date: "2027-02-02",
			approvingProtocolId: NEXT.id,
		});
		await set({
			kind: "meeting",
			date: "2027-02-02",
			approvingProtocolId: NEXT.id,
		});
		await set({ kind: "none" });
		await set({ kind: "motion", motionId: "M-7" });
		const api = host.exportsOf(MEETINGS) as MeetingsExports;
		await api.approveByCirculation(MINUTES.id, "Vote 4");
		expect(objector.asked).toEqual([
			{
				protocolId: MINUTES.id,
				by: "user",
				kind: "meeting",
				date: "2027-02-02",
				approvingProtocolId: NEXT.id,
			},
			{ protocolId: MINUTES.id, by: "plugin", kind: "circulation" },
		]);
	});

	it("keeps the minutes as they are, and gives its reason", async () => {
		await set({ kind: "circulation", reference: "Vote 1" });
		objector.objects = true;
		await objected(set({ kind: "meeting", date: "2027-02-02" }));
		const api = host.exportsOf(MEETINGS) as MeetingsExports;
		await objected(api.approveByCirculation(MINUTES.id, "Vote 4"));
		expect((await form()).approval).toMatchObject({ reference: "Vote 1" });
	});

	it("keeps an accepted motion from approving, and the panel says why", async () => {
		await set({ kind: "motion", motionId: "M-7" });
		expect(await form()).not.toHaveProperty("refusal");
		await events();
		objector.objects = true;
		decisions.set("M-7", {
			status: "accepted",
			protocolId: NEXT.id,
			date: "2027-02-02",
		});
		await emitChanged(["M-7"]);
		await host.deliverEvents();
		expect(objector.asked).toEqual([
			{
				protocolId: MINUTES.id,
				by: "motion",
				kind: "meeting",
				date: "2027-02-02",
				approvingProtocolId: NEXT.id,
				motionId: "M-7",
			},
		]);
		expect(await events()).toEqual([]);
		expect(await form()).toMatchObject({
			approval: { state: "unapproved", motionId: "M-7" },
			refusal: expect.any(String),
		});
		// Linking it again asks again: with no objection left, the motion approves.
		await objected(set({ kind: "motion", motionId: "M-7" }));
		objector.objects = false;
		expect(await set({ kind: "motion", motionId: "M-7" })).toMatchObject({
			state: "approved",
		});
	});
});

describe("the approval as other plugins read it", () => {
	const api = () => host.exportsOf(MEETINGS) as MeetingsExports;
	const VISITOR = { kind: "anonymous" } as const;
	const seen = (protocolId = MINUTES.id) =>
		host.as(VISITOR, () => api().approvalOf(protocolId));
	beforeEach(() => {
		board.anonymousRead = true;
		return () => void (board.anonymousRead = false);
	});

	it("is complete for editors, and what the badge shows for everybody else", async () => {
		await set({ kind: "motion", motionId: "M-7" });
		expect(await api().approvalOf(MINUTES.id)).toEqual({
			state: "unapproved",
			motionId: "M-7",
		});
		expect(await seen()).toEqual({ state: "unapproved" });

		await set({ kind: "circulation", reference: "Mail vote" });
		expect(await api().approvalOf(MINUTES.id)).toEqual({
			state: "circulation",
			reference: "Mail vote",
			stale: false,
		});
		expect(await seen()).toEqual({ state: "circulation", stale: false });
	});

	it("names the approving protocol to those who may read it", async () => {
		const approved = { state: "approved", date: "2027-03-02", stale: false };
		for (const [approvingProtocolId, shown] of [
			[LATER.id, { approvingProtocolId: LATER.id }],
			[NEXT.id, {}],
			[undefined, {}],
		] as const) {
			await set({
				kind: "meeting",
				date: "2027-03-02",
				...(approvingProtocolId === undefined ? {} : { approvingProtocolId }),
			});
			expect(await seen()).toEqual({ ...approved, ...shown });
		}
	});

	it("is nothing for a protocol that is not published or that the reader may not read", async () => {
		expect(await api().approvalOf(DRAFT.id)).toBeUndefined();
		board.anonymousRead = false;
		expect(await seen()).toBeUndefined();
	});
});

describe("the approval motion of a protocol whose text is gone", () => {
	it("approves the empty text, and an empty change list touches nothing", async () => {
		await call("setApproval", {
			protocolId: GONE.id,
			kind: "motion",
			motionId: "M-8",
		});
		protocols.splice(protocols.indexOf(GONE), 1);
		decisions.set("M-8", {
			status: "accepted",
			protocolId: NEXT.id,
			date: "2027-02-02",
		});
		await emitChanged([]);
		await host.deliverEvents();
		// raw-sql: the plugin's own table, read as the migrating login.
		const before =
			await host.admin`SELECT kind FROM plugin_builtin_meetings.approval WHERE protocol_id = ${GONE.id}`;
		expect(before[0]!.kind).toBeNull();
		await emitChanged(["M-8"]);
		await host.deliverEvents();
		// raw-sql: the plugin's own table, read as the migrating login.
		const [row] =
			await host.admin`SELECT kind, text_hash FROM plugin_builtin_meetings.approval WHERE protocol_id = ${GONE.id}`;
		expect(row).toEqual({ kind: "meeting", text_hash: textHash("") });
	});
});

describe("the approval and the text", () => {
	it("stores the hash of the public text it approved", async () => {
		await set({ kind: "meeting", date: "2027-02-02" });
		// raw-sql: the plugin's own table, read as the migrating login.
		const [row] =
			await host.admin`SELECT text_hash FROM plugin_builtin_meetings.approval WHERE protocol_id = ${MINUTES.id}`;
		expect(row!.text_hash).toBe(textHash(MINUTES.publicText));
	});

	it("goes stale on a republish with another text and is current again with the approved text", async () => {
		await set({
			kind: "meeting",
			date: "2027-02-02",
			approvingProtocolId: NEXT.id,
		});
		await events();
		// Unpublishing keeps the record.
		MINUTES.status = "draft";
		await fire("protocol.unpublish", MINUTES.id);
		expect(await badges()).toEqual([]);
		MINUTES.status = "published";
		await fire("protocol.publish", MINUTES.id);
		expect(await events()).toEqual([]);

		MINUTES.publicText = "## Minutes, corrected\n";
		await fire("protocol.publish", MINUTES.id);
		expect(await events()).toEqual([
			{
				protocolId: MINUTES.id,
				state: "stale",
				date: "2027-02-02",
				approvingProtocolId: NEXT.id,
			},
		]);
		expect((await badges()).flat()).toEqual([
			{
				label: "plugin_builtin_meetings_approval_badge_stale",
				tone: "warning",
				protocolId: NEXT.id,
			},
		]);

		MINUTES.publicText = "## Minutes of p-minutes\n";
		await fire("protocol.publish", MINUTES.id);
		expect(await events()).toEqual([
			{
				protocolId: MINUTES.id,
				state: "approved",
				date: "2027-02-02",
				approvingProtocolId: NEXT.id,
			},
		]);
	});

	it("marks an approval by circulation stale too, and leaves an unapproved protocol alone", async () => {
		await fire("protocol.publish", MINUTES.id);
		expect(await events()).toEqual([]);
		await set({ kind: "circulation" });
		MINUTES.publicText = "## Other\n";
		await fire("protocol.publish", MINUTES.id);
		expect((await badges()).flat()).toEqual([
			{
				label: "plugin_builtin_meetings_approval_badge_circulation_stale",
				tone: "warning",
			},
		]);
	});
});

describe("the badge", () => {
	it("says a published protocol is not yet approved, and that it is approved with the approving protocol", async () => {
		expect((await badges()).flat()).toEqual([
			{
				label: "plugin_builtin_meetings_approval_badge_unapproved",
				tone: "neutral",
			},
		]);
		await set({
			kind: "meeting",
			date: "2027-02-02",
			approvingProtocolId: NEXT.id,
		});
		expect((await badges()).flat()).toEqual([
			{
				label: "plugin_builtin_meetings_approval_badge_approved",
				tone: "success",
				protocolId: NEXT.id,
			},
		]);
		await set({ kind: "meeting", date: "2027-02-02" });
		expect((await badges()).flat()).toEqual([
			{
				label: "plugin_builtin_meetings_approval_badge_approved",
				tone: "success",
			},
		]);
		// A protocol that is not published has no badge.
		expect(await badges(DRAFT.id)).toEqual([]);
	});
});

describe("deleted protocols", () => {
	it("forgets the approval of a deleted protocol and the link to a deleted approving protocol", async () => {
		await set({
			kind: "meeting",
			date: "2027-01-19",
			approvingProtocolId: SECOND.id,
		});
		await call("setApproval", {
			protocolId: SECOND.id,
			kind: "meeting",
			date: "2027-03-02",
			approvingProtocolId: LATER.id,
		});
		await events();
		await fire("protocol.delete", SECOND.id);
		expect((await form(SECOND.id)).approval).toEqual({ state: "unapproved" });
		expect((await form()).approval).toEqual({
			state: "approved",
			date: "2027-01-19",
			stale: false,
		});
		expect(await events()).toEqual([
			{ protocolId: MINUTES.id, state: "approved", date: "2027-01-19" },
		]);
		// A protocol that approved nothing changes nothing.
		await fire("protocol.delete", EARLIER.id);
		expect(await events()).toEqual([]);
	});
});

describe("the circulation export", () => {
	it("approves a published protocol by circulation and refuses one that is not published", async () => {
		const api = host.exportsOf(MEETINGS) as MeetingsExports;
		await expect(api.approveByCirculation(DRAFT.id, "Vote 4")).resolves.toEqual(
			{
				approved: false,
			},
		);
		await expect(
			api.approveByCirculation(MINUTES.id, "Vote 4"),
		).resolves.toEqual({
			approved: true,
		});
		expect((await form()).approval).toEqual({
			state: "circulation",
			reference: "Vote 4",
			stale: false,
		});
		await api.approveByCirculation(MINUTES.id);
		expect((await form()).approval).toEqual({
			state: "circulation",
			stale: false,
		});
		await expect(
			api.approveByCirculation(MINUTES.id, "x".repeat(201)),
		).rejects.toThrow();
		await api.approveByCirculation(MINUTES.id, "  Vote 5  ");
		expect((await form()).approval).toMatchObject({ reference: "Vote 5" });
		await api.approveByCirculation(MINUTES.id, "   ");
		expect((await form()).approval).toEqual({
			state: "circulation",
			stale: false,
		});
		expect((await audit()).at(-1)).toMatchObject({ actor_kind: null });
	});
});

describe("the circulation export for a user", () => {
	it("refuses somebody who may not edit the protocol, and changes nothing", async () => {
		const api = host.exportsOf(MEETINGS) as MeetingsExports;
		const before = (await form()).approval;
		await expect(
			host.as({ kind: "user", id: "reader" }, () =>
				api.approveByCirculation(MINUTES.id, "Mine"),
			),
		).rejects.toThrow(AccessDenied);
		expect((await form()).approval).toEqual(before);
	});
});

describe("the approval table", () => {
	it.each([
		["an unknown kind", { kind: "vote", text_hash: "h" }],
		["a meeting approval without a date", { kind: "meeting", text_hash: "h" }],
		[
			"a date without a meeting approval",
			{ kind: "circulation", approved_on: "2027-01-01", text_hash: "h" },
		],
		["an approval without the text's hash", { kind: "circulation" }],
		["a row without an approval and without a motion", {}],
		[
			"a reference without a circulation",
			{
				kind: "meeting",
				approved_on: "2027-01-01",
				reference: "Vote",
				text_hash: "h",
			},
		],
		[
			"an empty reference",
			{ kind: "circulation", reference: "", text_hash: "h" },
		],
		[
			"a reference that is too long",
			{ kind: "circulation", reference: "x".repeat(201), text_hash: "h" },
		],
		[
			"an approving protocol without a meeting approval",
			{ kind: "circulation", approving_protocol_id: "p-x", text_hash: "h" },
		],
	])("refuses %s", async (_name, row) => {
		const values = { protocol_id: "p-check", ...row };
		// raw-sql: an insert that breaks a check constraint, as the migrating login.
		await expect(
			host.admin`INSERT INTO plugin_builtin_meetings.approval ${host.admin(values)}`,
		).rejects.toThrow(/approval_/);
	});
});
