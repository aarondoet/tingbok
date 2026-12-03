/*
 * Calls remote functions in tests without SvelteKit: runs the definition that the wrappers in
 * `#lib/server/remote-functions.ts` remember, the way SvelteKit would. The input is validated with the
 * schema (a query or command answers the typed error `invalid-input`; a form reports its
 * issues), then the permission is checked and the handler runs, in one transaction when it
 * writes. Typed errors are thrown as `HttpError`s, as in a real request.
 *
 * Messages need a locale: call `useLocale()` in the test file. Permissions need
 * `startPermissions()`, and writes a database (`database`, or the pool of `startDatabase()`).
 */
import { error, isValidationError, type RequestEvent } from "@sveltejs/kit";
import * as v from "valibot";
import type { Database } from "../../src/lib/server/db/index.ts";
import { raise } from "../../src/lib/server/errors.ts";
import {
	definitionOf,
	execute,
} from "../../src/lib/server/remote-functions.ts";

type Locals = Partial<App.Locals>;

export type CallOptions = {
	/** The request's locals (the signed-in user and session); anonymous by default. */
	locals?: Locals;
	/** Other parts of the request event the handler uses (cookies, url, …). */
	event?: Partial<RequestEvent>;
	/** The database writes run on, instead of the app's pool. */
	database?: Database;
};

/** A request event for a remote-function call. */
export function remoteEvent({
	locals = {},
	event = {},
}: CallOptions = {}): RequestEvent {
	return {
		url: new URL("http://localhost/"),
		request: new Request("http://localhost/", {
			headers: { "user-agent": "Vitest" },
		}),
		getClientAddress: () => "192.0.2.1",
		...event,
		locals: { ...locals } as App.Locals,
	} as RequestEvent;
}

/** A stand-in for SvelteKit's `issue` builder: `issue.field(message)` names the field's path. */
function issueBuilder(path: (string | number)[] = []): unknown {
	return new Proxy(() => {}, {
		get: (_target, key: string) => issueBuilder([...path, key]),
		apply: (_target, _this, [message]: [string]) => ({ message, path }),
	});
}

/** Calls a remote query or command with `input`; resolves to its result. */
export async function callRemote<Output>(
	remote: (input: never) => unknown,
	input?: unknown,
	options: CallOptions = {},
): Promise<Output> {
	const def = definitionOf(remote);
	if (!def || def.kind === "form") {
		throw new Error(
			"Not a remote query or command made with the wrappers of #lib/server/remote-functions.ts",
		);
	}
	let value = input;
	// As SvelteKit: a function without a schema takes no input.
	if (!def.schema && input !== undefined) error(400, "Bad Request");
	if (def.schema) {
		const result = await v.safeParseAsync(def.schema, input);
		if (!result.success) raise("invalid-input");
		value = result.output;
	}
	return (await execute(def, value, remoteEvent(options), {
		database: options.database,
	})) as Output;
}

/** A form's outcome: its result, or the issues of its fields (as SvelteKit reports them). */
export type FormOutcome<Output> =
	| { result: Output; issues?: undefined }
	| { result?: undefined; issues: { message: string; path: string[] }[] };

/** Submits a remote form with its fields, as `FormData` would carry them (after parsing). */
export async function submitForm<Output>(
	remote: object,
	data: Record<string, unknown>,
	options: CallOptions = {},
): Promise<FormOutcome<Output>> {
	const def = definitionOf(remote);
	if (def?.kind !== "form") {
		throw new Error(
			"Not a remote form made with the wrappers of #lib/server/remote-functions.ts",
		);
	}
	const pathOf = (issue: v.BaseIssue<unknown>) =>
		(issue.path ?? []).map((item) => String(item.key));
	const parsed = await v.safeParseAsync(def.schema!, data);
	if (!parsed.success) {
		return {
			issues: parsed.issues.map((issue) => ({
				message: issue.message,
				path: pathOf(issue),
			})),
		};
	}
	try {
		const result = (await execute(def, parsed.output, remoteEvent(options), {
			issue: issueBuilder(),
			database: options.database,
		})) as Output;
		return { result };
	} catch (error) {
		if (!isValidationError(error)) throw error;
		return {
			issues: error.issues.map((issue) => ({
				message: issue.message,
				path: (issue.path ?? []).map((item) =>
					String(typeof item === "object" ? item.key : item),
				),
			})),
		};
	}
}
