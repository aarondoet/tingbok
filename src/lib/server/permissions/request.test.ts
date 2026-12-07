import { isHttpError } from "@sveltejs/kit";
import { describe, expect, it, vi } from "vitest";
import {
	snapshot,
	typeAccess,
	typeRef,
} from "../../../../tests/helpers/permissions.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { corePermissions } from "./core.ts";
import { createPolicy } from "./policy.ts";
import { buildRegistry } from "@tingbok/plugin-sdk/runtime";
import { actorOf, requestPolicy, requirePermission } from "./request.ts";

useLocale("en");

const getRequestEvent = vi.hoisted(() => vi.fn());
vi.mock("$app/server", () => ({ getRequestEvent }));
const loadPolicy = vi.hoisted(() => vi.fn());
vi.mock("./index.ts", () => ({ loadPolicy }));

const policy = createPolicy({
	registry: buildRegistry([corePermissions]),
	types: snapshot({ t: typeAccess({ public: ["member"] }) }),
	adminGroup: "admin",
});

function locals(groups?: string[]): App.Locals {
	return (
		groups
			? {
					user: {
						id: "u1",
						name: "Ida",
						email: "ida@example.org",
						locale: "de",
						groups: new Set(groups),
					},
				}
			: {}
	) as App.Locals;
}

async function statusOf(
	promise: Promise<unknown>,
): Promise<string | undefined> {
	try {
		await promise;
	} catch (error) {
		if (isHttpError(error)) return `${error.status} ${error.body.code}`;
		throw error;
	}
	return undefined;
}

describe("actorOf", () => {
	it("is the signed-in user with their groups, or an anonymous visitor", () => {
		const member = locals(["member"]);
		expect(actorOf(member)).toEqual({
			kind: "user",
			id: "u1",
			groups: member.user!.groups,
		});
		expect(actorOf(locals())).toEqual({ kind: "anonymous" });
	});
});

describe("requestPolicy", () => {
	it("loads the policy once per request, from the current request by default", async () => {
		loadPolicy.mockReset().mockResolvedValue(policy);
		const request = locals();
		getRequestEvent.mockReturnValue({ locals: request });
		expect(await requestPolicy()).toBe(policy);
		expect(await requestPolicy(request)).toBe(policy);
		expect(loadPolicy).toHaveBeenCalledOnce();
		await requestPolicy(locals());
		expect(loadPolicy).toHaveBeenCalledTimes(2);
	});

	it("loads again after a failure", async () => {
		loadPolicy
			.mockReset()
			.mockRejectedValueOnce(new Error("database down"))
			.mockResolvedValue(policy);
		const request = locals();
		await expect(requestPolicy(request)).rejects.toThrow("database down");
		expect(await requestPolicy(request)).toBe(policy);
	});
});

describe("requirePermission", () => {
	it("returns the actor and the policy when the permission is held", async () => {
		loadPolicy.mockReset().mockResolvedValue(policy);
		const member = locals(["member"]);
		getRequestEvent.mockReturnValue({ locals: member });
		const { actor, policy: used } = await requirePermission(
			"core:protocol.read",
			typeRef("t"),
		);
		expect(actor).toEqual(actorOf(member));
		expect(used).toBe(policy);
		expect(
			(await requirePermission("core:token.create", undefined, member)).actor
				.kind,
		).toBe("user");
	});

	it("answers a signed-in user with forbidden (403) and an anonymous visitor with unauthenticated (401)", async () => {
		loadPolicy.mockReset().mockResolvedValue(policy);
		expect(
			await statusOf(
				requirePermission(
					"core:protocol.edit",
					typeRef("t"),
					locals(["member"]),
				),
			),
		).toBe("403 forbidden");
		expect(
			await statusOf(
				requirePermission("core:protocol.read", typeRef("t"), locals()),
			),
		).toBe("401 unauthenticated");
		// Fail closed: a type-scoped permission without its resource.
		expect(
			await statusOf(
				requirePermission("core:protocol.read", undefined, locals(["member"])),
			),
		).toBe("403 forbidden");
	});
});
