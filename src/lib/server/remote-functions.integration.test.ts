import { invalid, isHttpError } from "@sveltejs/kit";
import * as v from "valibot";
import { afterAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import {
	callRemote,
	remoteEvent,
	submitForm,
} from "../../../tests/helpers/remote-functions.ts";
import { dbConnectionOptions } from "./config.ts";
import { connect } from "./db/client.ts";
import { migrateDatabase } from "./db/migrate.ts";
import { instanceSetting } from "./db/schema/index.ts";
import { startPermissions, stopPermissions } from "./permissions/index.ts";
import {
	definitionOf,
	remoteCommand,
	remoteForm,
	remoteQuery,
} from "./remote-functions.ts";

/** SvelteKit's wrappers, reduced to what the tests need: the handler SvelteKit would call. */
const getRequestEvent = vi.hoisted(() => vi.fn());
vi.mock("$app/server", () => {
	const make =
		(type: string) =>
		(...args: unknown[]) => ({
			__: { type },
			schema: args.length === 2 ? args[0] : undefined,
			call: args.at(-1) as (input?: unknown, issue?: unknown) => unknown,
		});
	return {
		query: make("query"),
		command: make("command"),
		form: make("form"),
		getRequestEvent,
	};
});

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 2);
startPermissions(config, { database: db });
afterAll(async () => {
	stopPermissions();
	await close();
});

// raw-sql: one meeting type whose managers are the group "chair".
const [type] = await database.sql`
	INSERT INTO meeting_type DEFAULT VALUES RETURNING id`;
await database.sql`
	INSERT INTO meeting_type_access (type_id, level, group_name)
	VALUES (${type!.id}, 'manage', 'chair')`;

const member = {
	user: {
		id: "u1",
		name: "Ida",
		email: "ida@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
};
const chair = { user: { ...member.user, groups: new Set(["chair"]) } };

const double = remoteQuery(
	v.object({ n: v.number() }),
	{ permission: "core:session.manage" },
	({ n }, { actor, policy, event }) => ({
		doubled: n * 2,
		actor: actor.kind,
		policy: typeof policy.can,
		path: event.url.pathname,
	}),
);
const greeting = remoteQuery({ permission: "core:locale.choose" }, () => "hi");

const save = remoteCommand(
	v.object({ key: v.string(), fail: v.optional(v.boolean(), false) }),
	{ permission: "core:session.manage", write: true },
	async ({ key, fail }, { tx }) => {
		await tx.insert(instanceSetting).values({ key, value: true });
		if (fail) throw new Error("a later step failed");
		return { saved: key };
	},
);
const ping = remoteCommand(
	{ permission: "core:session.manage", write: false },
	(_input, { actor }) => actor.kind,
);

const resource = vi.fn((input: { name: string }) => {
	expect(input.name).toBeTypeOf("string");
	return { kind: "type" as const, id: type!.id as string };
});
const rename = remoteForm(
	v.object({ name: v.pipe(v.string(), v.nonEmpty("Enter a name.")) }),
	{ permission: "core:meeting-type.manage", resource, write: false },
	({ name }, _context, issue) => {
		if (name === "taken") invalid(issue.name("That name is taken."));
		return { renamed: name };
	},
);

async function failure(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (error) {
		if (isHttpError(error)) return error.body;
		throw error;
	}
	throw new Error("expected a typed error");
}

const keys = async () =>
	(await db.query.instanceSetting.findMany()).map((row) => row.key);

describe("the wrappers", () => {
	it("hand SvelteKit the schema and a handler that runs for the current request", async () => {
		const sveltekit = double as unknown as {
			schema: unknown;
			call: (input: unknown) => Promise<unknown>;
		};
		expect(sveltekit.schema).toBe(definitionOf(double)!.schema);
		getRequestEvent.mockReturnValue(remoteEvent({ locals: member }));
		expect(await sveltekit.call({ n: 2 })).toMatchObject({ doubled: 4 });
		expect(
			await (greeting as unknown as { call: () => Promise<unknown> }).call(),
		).toBe("hi");
		expect(
			await (ping as unknown as { call: () => Promise<unknown> }).call(),
		).toBe("user");
		getRequestEvent.mockReturnValue(remoteEvent());
		await expect(
			(save as unknown as { call: (input: unknown) => Promise<unknown> }).call({
				key: "x",
			}),
		).rejects.toMatchObject({ status: 401 });
		const formCall = (
			rename as unknown as {
				call: (input: unknown, issue: unknown) => Promise<unknown>;
			}
		).call;
		getRequestEvent.mockReturnValue(remoteEvent({ locals: chair }));
		expect(await formCall({ name: "Board" }, {})).toEqual({
			renamed: "Board",
		});
	});

	it("remember their definition", () => {
		expect(definitionOf(double)).toMatchObject({
			kind: "query",
			permission: "core:session.manage",
			write: false,
		});
		expect(definitionOf(greeting)!.schema).toBeUndefined();
		expect(definitionOf(save)).toMatchObject({ kind: "command", write: true });
		expect(definitionOf(rename)).toMatchObject({ kind: "form", write: false });
		expect(definitionOf({})).toBeUndefined();
	});
});

describe("a query", () => {
	it("runs the handler with the actor, the policy and the request", async () => {
		expect(await callRemote(double, { n: 3 }, { locals: member })).toEqual({
			doubled: 6,
			actor: "user",
			policy: "function",
			path: "/",
		});
		expect(await callRemote(greeting)).toBe("hi");
	});

	it("answers invalid input with the typed error invalid-input", async () => {
		expect(
			await failure(callRemote(double, { n: "3" }, { locals: member })),
		).toEqual({
			status: 400,
			code: "invalid-input",
			message: "The request was not valid.",
		});
	});

	it("answers a missing permission with unauthenticated or forbidden", async () => {
		expect(await failure(callRemote(double, { n: 1 }))).toMatchObject({
			status: 401,
			code: "unauthenticated",
			message: "Sign in to do this.",
		});
	});
});

describe("a writing command", () => {
	it("commits its writes in one transaction", async () => {
		expect(
			await callRemote(save, { key: "a" }, { locals: member, database: db }),
		).toEqual({ saved: "a" });
		expect(await keys()).toContain("a");
	});

	it("rolls every write back when a later step fails", async () => {
		await expect(
			callRemote(
				save,
				{ key: "b", fail: true },
				{ locals: member, database: db },
			),
		).rejects.toThrow("a later step failed");
		expect(await keys()).not.toContain("b");
	});

	it("writes nothing without the permission", async () => {
		expect(
			await failure(callRemote(save, { key: "c" }, { database: db })),
		).toMatchObject({ code: "unauthenticated" });
		expect(await keys()).not.toContain("c");
	});

	it("without input and without writing, gets no transaction", async () => {
		expect(await callRemote(ping, undefined, { locals: member })).toBe("user");
	});
});

describe("a form", () => {
	it("checks the permission on the resource from its input", async () => {
		expect(
			await submitForm(rename, { name: "Board" }, { locals: chair }),
		).toEqual({ result: { renamed: "Board" } });
		expect(resource).toHaveBeenCalledWith(
			{ name: "Board" },
			expect.objectContaining({ locals: expect.anything() }),
		);
		expect(
			await failure(submitForm(rename, { name: "Board" }, { locals: member })),
		).toMatchObject({
			status: 403,
			code: "forbidden",
			message: "You are not allowed to do this.",
		});
	});

	it("reports the schema's issues on their fields, before checking anything", async () => {
		resource.mockClear();
		expect(await submitForm(rename, { name: "" }, { locals: chair })).toEqual({
			issues: [{ message: "Enter a name.", path: ["name"] }],
		});
		expect(resource).not.toHaveBeenCalled();
	});

	it("reports the handler's issues on their fields", async () => {
		expect(
			await submitForm(rename, { name: "taken" }, { locals: chair }),
		).toEqual({ issues: [{ message: "That name is taken.", path: ["name"] }] });
	});

	it("is not callable as a query, nor a query as a form", async () => {
		await expect(callRemote(rename as never, {})).rejects.toThrow(
			"Not a remote query or command",
		);
		await expect(submitForm(double, {})).rejects.toThrow("Not a remote form");
	});
});
