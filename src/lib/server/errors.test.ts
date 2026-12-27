import { isHttpError } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import { createHandleError, raise } from "./errors.ts";

useLocale("de");

function thrown(run: () => unknown): unknown {
	try {
		run();
	} catch (error) {
		return error;
	}
	return undefined;
}

const event = { url: new URL("http://localhost/x") } as never;

describe("raise", () => {
	it("ends the request with the code's status, the code and a localised message", () => {
		const error = thrown(() => raise("forbidden"));
		expect(isHttpError(error, 403)).toBe(true);
		expect((error as { body: App.Error }).body).toEqual({
			status: 403,
			code: "forbidden",
			message: "Dafür fehlt die Berechtigung.",
		});
		expect(
			isHttpError(
				thrown(() => raise("unauthenticated")),
				401,
			),
		).toBe(true);
		expect(
			isHttpError(
				thrown(() => raise("invalid-input")),
				400,
			),
		).toBe(true);
	});
});

describe("raise outside a request", () => {
	it("still ends with its code, in English", () => {
		setContextProvider(() => undefined);
		const error = thrown(() => raise("forbidden"));
		expect((error as { body: App.Error }).body).toEqual({
			status: 403,
			code: "forbidden",
			message: "You are not allowed to do this.",
		});
	});
});

describe("handleError", () => {
	it("gives invalid remote-function input the typed error invalid-input", () => {
		const log = { error: vi.fn() };
		expect(
			createHandleError(log)({
				kind: "validation",
				error: { status: 400, message: "Bad Request" },
				issues: [{ message: "Invalid type" }],
				event,
			}),
		).toEqual({ code: "invalid-input", message: "Die Anfrage war ungültig." });
		expect(log.error).not.toHaveBeenCalled();
	});

	it("logs unexpected errors and keeps SvelteKit's generic message", () => {
		const log = { error: vi.fn() };
		const cause = new Error("boom");
		expect(
			createHandleError(log)({ kind: "unknown", error: cause, event }),
		).toBeUndefined();
		expect(log.error).toHaveBeenCalledWith(
			{ err: cause, path: "/x" },
			"Unexpected error while handling a request",
		);
	});

	it("leaves app and framework errors as they are", () => {
		const log = { error: vi.fn() };
		const handle = createHandleError(log);
		expect(
			handle({
				kind: "app",
				error: { status: 403, message: "x", code: "forbidden" },
				event,
			}),
		).toBeUndefined();
		expect(
			handle({
				kind: "framework",
				error: { status: 404, message: "Not Found" },
				event,
			}),
		).toBeUndefined();
		expect(log.error).not.toHaveBeenCalled();
	});
});
