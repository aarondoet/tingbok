/*
 * A stand-in for `$app/server` in Node tests of remote functions:
 * `vi.mock("$app/server", () => import("<path>/tests/helpers/app-server.ts"))`. `query`,
 * `command` and `form` return an object that SvelteKit accepts as a remote function (its `__`
 * marker) and that exposes what SvelteKit would hold: the schema and the handler it calls
 * (`call`). Set the current request with `getRequestEvent.mockReturnValue(...)`.
 */
import type { RequestEvent } from "@sveltejs/kit";
import { vi } from "vitest";

/** What a remote function looks like to tests. */
export type FakeRemote = {
	__: { type: string };
	schema: unknown;
	call: (input?: unknown, issue?: unknown) => Promise<unknown>;
};

export const getRequestEvent = vi.fn<() => RequestEvent>();

const make =
	(type: string) =>
	(...args: unknown[]): FakeRemote => ({
		__: { type },
		schema: args.length === 2 ? args[0] : undefined,
		call: args.at(-1) as FakeRemote["call"],
	});

export const query = make("query");
export const command = make("command");
export const form = make("form");

/** A remote function seen as the stand-in. */
export const fake = (remote: unknown): FakeRemote => remote as FakeRemote;
