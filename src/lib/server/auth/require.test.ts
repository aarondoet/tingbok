import { isHttpError } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import { requireUser } from "./require.ts";

const getRequestEvent = vi.hoisted(() => vi.fn());
vi.mock("$app/server", () => ({ getRequestEvent }));

const ida = { id: "u1", name: "Ida", email: "ida@example.org", locale: "de" };

describe("requireUser", () => {
	it("returns the signed-in user", () => {
		expect(requireUser({ user: ida } as App.Locals)).toBe(ida);
	});

	it("answers 401 when nobody is signed in", () => {
		let thrown: unknown;
		try {
			requireUser({} as App.Locals);
		} catch (error) {
			thrown = error;
		}
		expect(isHttpError(thrown, 401)).toBe(true);
	});

	it("reads the current request by default", () => {
		getRequestEvent.mockReturnValue({ locals: { user: ida } });
		expect(requireUser()).toBe(ida);
	});
});
