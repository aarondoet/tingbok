import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import type { FakeRemote } from "../../../tests/helpers/app-server.ts";
import {
	create,
	remove,
	saveAccessLists,
	saveRules,
	saveSettings,
} from "./meeting-types.remote.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

// The wrapper (permissions, transaction) is exercised by the integration test. Here each function
// keeps its handler, run with a fixed event and transaction, so the outcomes the server module
// reports can be given without a database.
const outcomes = vi.hoisted(() => ({
	conflict: undefined as string | undefined,
	found: true,
	deleted: "deleted" as string,
}));

vi.mock("#lib/server/remote-functions.ts", async () => {
	const { form } = await import("$app/server");
	return {
		remoteForm: (
			schema: unknown,
			_access: unknown,
			handler: (input: unknown, context: unknown, issue: unknown) => unknown,
		) =>
			form(schema as never, (input: unknown, issue: unknown) =>
				handler(
					input,
					{
						event: { locals: { user: { id: "u" }, i18n: { locale: "en" } } },
						tx: {},
					},
					issue,
				),
			),
	};
});
vi.mock("#lib/server/audit/log.ts", () => ({
	auditRequestOf: () => undefined,
}));
vi.mock("#lib/server/db/index.ts", () => ({
	transaction: (run: (tx: unknown) => unknown) => run({}),
}));
vi.mock("#lib/server/meeting-types/admin.ts", () => ({
	conflictOf: async () => outcomes.conflict,
	createMeetingType: async () => "00000000-0000-4000-8000-0000000000d1",
	updateMeetingType: async () => outcomes.found,
	replaceAccessLists: async () => outcomes.found,
	replaceRules: async () => outcomes.found,
	deleteMeetingType: async () => outcomes.deleted,
}));

useLocale("en");

const id = "00000000-0000-4000-8000-0000000000d2";
// The field issues a form reports: each one is recorded as the message it was given.
const issue = new Proxy(
	{},
	{ get: () => (message: string) => ({ message }) },
) as Record<string, (message: string) => unknown>;

/** The function as the test sees it: the handler is called with the input and the issues. */
const callOf = (remote: unknown) => (remote as FakeRemote).call;

/** Runs a call and returns what it throws (a refusal or a redirect). */
async function thrownBy(run: () => unknown): Promise<unknown> {
	try {
		await run();
	} catch (thrown) {
		return thrown;
	}
	throw new Error("The call did not stop");
}

describe("the meeting type remote functions", () => {
	it("creates a type and redirects to its settings", async () => {
		const thrown = (await thrownBy(() =>
			callOf(create)({ name: "Board", shortName: "Bd" }, issue),
		)) as { status: number; location: string };
		expect(thrown).toMatchObject({
			status: 303,
			location: "/meeting-types/00000000-0000-4000-8000-0000000000d1",
		});
	});

	it("refuses a taken name or short name as a field problem on create", async () => {
		outcomes.conflict = "name";
		await expect(
			callOf(create)({ name: "Board", shortName: "Bd" }, issue),
		).rejects.toThrow();
		outcomes.conflict = "short-name";
		await expect(
			callOf(create)({ name: "Board", shortName: "Bd" }, issue),
		).rejects.toThrow();
		outcomes.conflict = undefined;
	});

	it("refuses a settings save whose name or short name another type has", async () => {
		outcomes.conflict = "name";
		await expect(callOf(saveSettings)({ id }, issue)).rejects.toThrow();
		outcomes.conflict = "short-name";
		await expect(callOf(saveSettings)({ id }, issue)).rejects.toThrow();
		outcomes.conflict = undefined;
	});

	it("answers a settings save for a type that has gone with not found", async () => {
		outcomes.found = false;
		expect(
			await thrownBy(() => callOf(saveSettings)({ id }, issue)),
		).toMatchObject({ status: 404, body: { code: "meeting-type-not-found" } });
		outcomes.found = true;
	});

	it("answers a rules save for a type that has gone with not found", async () => {
		outcomes.found = false;
		expect(
			await thrownBy(() => callOf(saveRules)({ id, rules: [] }, issue)),
		).toMatchObject({ status: 404, body: { code: "meeting-type-not-found" } });
		outcomes.found = true;
	});

	it("answers an access-list save for a type that has gone with not found", async () => {
		outcomes.found = false;
		expect(
			await thrownBy(() => callOf(saveAccessLists)({ id, access: {} }, issue)),
		).toMatchObject({ status: 404, body: { code: "meeting-type-not-found" } });
		outcomes.found = true;
	});

	it("answers a deletion of a type that has gone with not found", async () => {
		outcomes.deleted = "not-found";
		expect(await thrownBy(() => callOf(remove)({ id }, issue))).toMatchObject({
			status: 404,
			body: { code: "meeting-type-not-found" },
		});
		outcomes.deleted = "deleted";
	});

	it("refuses a deletion of a type with protocols with a typed error", async () => {
		outcomes.deleted = "has-protocols";
		expect(await thrownBy(() => callOf(remove)({ id }, issue))).toMatchObject({
			body: { code: "meeting-type-has-protocols" },
		});
		outcomes.deleted = "deleted";
	});

	it("redirects to the list after a deletion", async () => {
		expect(await thrownBy(() => callOf(remove)({ id }, issue))).toMatchObject({
			status: 303,
			location: "/meeting-types?deleted=1",
		});
	});
});
