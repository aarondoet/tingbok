import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	defaultOptions,
	type RunningMockOidc,
	startMockOidc,
} from "@tingbok/mock-oidc";
import { afterAll, expect, it } from "vitest";
import { startAiService } from "../../../../tests/helpers/ai-service.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { SEED_BODY } from "../../../../tests/helpers/publish-seed.ts";
import {
	type Instance,
	startInstances,
	until,
} from "../../../../tests/multi-instance/harness.ts";
import { pluginActions } from "../../../../tests/multi-instance/plugin-action.ts";
import {
	mockUser,
	PUBLIC_URL,
	signIn,
} from "../../../../tests/multi-instance/session.ts";
import { piecePath } from "../../paths.ts";

/*
 * Two instances share the recordings, their audio and the work: each part is heard once, whichever instance took its
 * pieces, a suggestion is written once, and it enters the protocol once however many people accept it.
 */
const database = await useTestDatabase();
const ai = await startAiService();
afterAll(() => ai.close());
const mock: RunningMockOidc = await startMockOidc(
	{
		...defaultOptions({}),
		keyFile: join(mkdtempSync(join(tmpdir(), "mock-oidc-")), "key.pem"),
	},
	{ port: 0, host: "127.0.0.1" },
);
afterAll(() => mock.close());
mock.mock.options.issuer = mock.url;
const [a, b] = (await startInstances(2, database, {
	PUBLIC_URL,
	OIDC_ISSUER: mock.url,
	OIDC_CLIENT_ID: "tingbok-dev",
	OIDC_CLIENT_SECRET: "tingbok-dev-secret",
	OIDC_ADMIN_GROUP: "admin",
	ADDRESS_HEADER: "X-Forwarded-For",
	AI_ASSIST_ALLOW_PRIVATE: "http://127.0.0.1",
})) as [Instance, Instance];

type View = {
	notice: { text: string; hash: string };
	recordings: { heard: number; parts: number; assigning?: string }[];
	passages: { id: string; text: string }[];
	items: {
		anchor: string;
		title: string;
		start?: string;
		suggestion?: { id: string; state: string; text: string };
	}[];
};
const PARTS = 4;

it("hears, writes and accepts everything once, whichever instance does the work", async () => {
	// raw-sql: the notice of the administrators, written before the instances read it.
	await database.sql`
		INSERT INTO plugin_setting (plugin_id, scope, value)
		VALUES ('tingbok:ai-assist', 'global', ${database.sql.json({ notice: "Our own machine." })})`;
	const plugins = "builtin:motions,tingbok:ai-assist";
	const enabled = await fetch(
		`${a.url}/test/plugin-pages?active=${encodeURIComponent(plugins)}`,
	);
	expect(enabled.status, await enabled.text()).toBe(200);
	await until(async () => {
		const response = await fetch(`${b.url}/test/plugin-pages`);
		const { active } = (await response.json()) as { active: string[] };
		return active.includes("tingbok:ai-assist");
	});
	mockUser(mock, "ada", {
		name: "Ada Assist",
		email: "ada@example.org",
		groups: ["admin"],
	});
	const address = "198.51.100.72";
	const cookies = await signIn(mock, "ada", a, b, address);
	const act = pluginActions("tingbok:ai-assist", { cookies, address });

	const seeded = await fetch(`${a.url}/test/confidential`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(SEED_BODY),
	});
	expect(seeded.status).toBe(200);
	const { typeId, protocolId } = (await seeded.json()) as {
		typeId: string;
		protocolId: string;
	};
	// raw-sql: the test route publishes, and only a protocol that is not published takes recordings.
	await database.sql`
		UPDATE protocol SET status = 'draft', published_at = NULL WHERE id = ${protocolId}`;

	await expect(
		act(a, "saveService", {
			...{ name: "Local", address: ai.url, secret: "key", dropSecret: false },
			...{ textModel: "writer", speechModel: "listener", allowsInternal: true },
		}),
	).resolves.toEqual({});
	const [service] = await act<{ id: string }[]>(b, "services");
	await expect(
		act(b, "saveTypeSettings", {
			...{ typeId, textService: service!.id, textInternal: true },
			...{ speechService: service!.id, instructions: "" },
		}),
	).resolves.toEqual({ saved: true });
	const panel = (instance: Instance) =>
		act<View>(instance, "panel", { protocolId });
	expect((await panel(a)).notice.text).toBe("Our own machine.");

	// -- A recording whose pieces go to both instances -----------------------------------------------------

	ai.hear = ({ bytes }) => ({
		text: `Heard ${new TextDecoder().decode(bytes)}.`,
	});
	ai.write = (prompt) =>
		prompt.includes('"starts"')
			? '{"starts":[{"item":1,"passage":2}]}'
			: "The budget was approved.";
	const { notice } = await panel(a);
	const { id: recordingId, missing } = await act<{
		id: string;
		missing: number[];
	}>(a, "startRecording", {
		...{ protocolId, name: "meeting.mp3", size: 1, seconds: PARTS * 600 },
		...{ notice: notice.hash, everybodyAgreed: true },
	});
	expect(missing).toHaveLength(PARTS);
	await Promise.all(
		missing.map(async (part) => {
			for (const [piece, instance] of [a, b].entries()) {
				const path = piecePath({ protocolId, recordingId, part, piece });
				const response = await fetch(`${instance.url}${path}`, {
					method: "PUT",
					headers: {
						"content-type": "application/octet-stream",
						origin: PUBLIC_URL,
						cookie: cookies.header(),
						"x-forwarded-for": address,
					},
					body: `${part}${"ab"[piece]}`,
				});
				expect(response.ok, await response.text()).toBe(true);
			}
			// Both instances are told that the part is complete, as after a lost answer.
			const input = {
				...{ protocolId, recordingId, part, pieces: 2 },
				type: "audio/ogg",
			};
			await Promise.all(
				[a, b].map((instance) =>
					expect(act(instance, "finishPart", input)).resolves.toEqual({
						finished: true,
					}),
				),
			);
		}),
	);
	await until(async () => {
		const [recording] = (await panel(b)).recordings;
		return recording!.heard === PARTS && recording!.assigning === undefined;
	}, 60_000);
	const heard = await panel(a);
	expect(heard.passages.map(({ text }) => text)).toEqual(
		missing.map((part) => `Heard ${part}a${part}b.`),
	);
	expect(heard.items[0]!.start).toBe(heard.passages[1]!.id);
	expect(ai.asked.filter(({ kind }) => kind === "hear")).toHaveLength(PARTS);
	expect(ai.asked.filter(({ kind }) => kind === "write")).toHaveLength(1);

	// -- A suggestion that two people accept ---------------------------------------------------------------

	const { anchor } = heard.items[0]!;
	await expect(act(b, "suggest", { protocolId, anchor })).resolves.toEqual({
		problem: "notice",
	});
	await act(a, "confirmNotice", { protocolId, notice: notice.hash });
	await expect(act(b, "suggest", { protocolId, anchor })).resolves.toEqual({});
	const suggestion = async () => (await panel(a)).items[0]!.suggestion;
	await until(async () => (await suggestion())!.state === "ready", 60_000);
	const { id, text } = (await suggestion())!;
	expect(text).toBe("The budget was approved.");
	expect(ai.asked.filter(({ kind }) => kind === "write")).toHaveLength(2);
	const answers = await Promise.all(
		[a, b, a, b].map((instance) =>
			act<{ problem?: string }>(instance, "accept", { protocolId, id }),
		),
	);
	expect(answers.filter(({ problem }) => problem === undefined)).toHaveLength(
		1,
	);
	await until(async () => (await suggestion()) === undefined);

	// -- Everything goes with the publication --------------------------------------------------------------

	// raw-sql: what the app's publish flow sets, and the event it emits.
	await database.sql`
		UPDATE protocol SET status = 'published', published_at = now() WHERE id = ${protocolId}`;
	// raw-sql: the event reaches the plugin on whichever instance takes it.
	await database.sql`
		INSERT INTO event_outbox (id, name, payload)
		VALUES (gen_random_uuid(), 'core:protocol.publish', ${database.sql.json({ protocolId, typeId })})`;
	await Promise.all(
		[a, b].map(async ({ url }) => {
			await fetch(`${url}/test/outbox?op=register`);
			await fetch(`${url}/test/outbox?op=emit&n=1`);
		}),
	);
	await until(async () => {
		const { recordings, passages } = await panel(b);
		return recordings.length === 0 && passages.length === 0;
	}, 60_000);
}, 180_000);
