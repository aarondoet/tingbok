import { isHttpError } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.server.ts";

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }));

// The policy allows the request (the cache can lag a deletion), but the row is gone.
vi.mock("#lib/server/permissions/request.ts", () => ({
	requirePermission: async () => ({
		actor: { kind: "user", id: "a" },
		policy: { can: () => false },
	}),
}));
vi.mock("#lib/server/db/index.ts", () => ({
	db: () => ({
		query: {
			meetingType: { findFirst },
			protocol: { findFirst: async () => undefined },
		},
	}),
}));

useLocale("en");

const locals = {
	user: { id: "a", groups: new Set<string>() },
	i18n: { locale: "en" },
} as never;

describe("the meeting type settings load", () => {
	it("is not found when the type was removed after the policy admitted the request", async () => {
		findFirst.mockResolvedValueOnce(undefined);
		const thrown = await Promise.resolve(
			load({
				locals,
				params: { id: "5c7e4d2a-0000-4000-8000-000000000003" },
				url: new URL("http://localhost/meeting-types/x"),
			} as never),
		).catch((error: unknown) => error);
		expect(isHttpError(thrown)).toBe(true);
		expect((thrown as { status: number }).status).toBe(404);
	});
});
