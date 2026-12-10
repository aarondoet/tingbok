import { describe, expect, it, vi } from "vitest";
import { Temporal } from "#lib/time/temporal.ts";
import type { CurrentGroups } from "../auth/groups.ts";
import type { Policy } from "../permissions/policy.ts";
import { accessOf, type AccessDeps, isFrozen } from "./access.ts";

const PROTOCOL = "0190a3f2-7c1e-7d4a-9b8e-1234567890ab";
const TYPE = "0190a3f2-0000-7d4a-9b8e-1234567890ab";

/** Access deps whose policy grants the given permissions and whose protocol has the given status. */
function deps({
	current = {
		kind: "groups",
		groups: new Set(["board-member"]),
	} as CurrentGroups,
	status = "draft",
	granted = [] as string[],
	protocol = true,
} = {}) {
	const groups = { current: vi.fn(async () => current) };
	const can = vi.fn((_actor: unknown, permission: string) =>
		granted.includes(permission),
	);
	const deps: AccessDeps = {
		groups,
		loadProtocol: vi.fn(async () =>
			protocol
				? { id: PROTOCOL, typeId: TYPE, status: status as never }
				: undefined,
		),
		loadPolicy: vi.fn(async () => ({ can }) as unknown as Policy),
	};
	return { deps, groups, can };
}

describe("accessOf", () => {
	it("ends the access when the user's sessions have ended", async () => {
		const { deps: d, can } = deps({
			current: { kind: "ended", reason: "rejected" },
		});
		expect(await accessOf(d, "user-1", PROTOCOL)).toEqual({ kind: "ended" });
		expect(can).not.toHaveBeenCalled();
	});

	it("reports a protocol that does not exist", async () => {
		const { deps: d } = deps({ protocol: false });
		expect(await accessOf(d, "user-1", PROTOCOL)).toEqual({ kind: "missing" });
	});

	it("grants writing to an editor of a draft and reading with it", async () => {
		const {
			deps: d,
			groups,
			can,
		} = deps({
			granted: ["core:protocol.edit", "core:protocol.read-internal"],
		});
		const within = Temporal.Duration.from({ seconds: 5 });
		const access = await accessOf(d, "user-1", PROTOCOL, within);
		expect(groups.current).toHaveBeenCalledWith("user-1", within);
		expect(access).toMatchObject({
			kind: "granted",
			read: true,
			write: true,
			published: false,
			ref: { kind: "protocol", id: PROTOCOL, typeId: TYPE, published: false },
			actor: { kind: "user", id: "user-1", groups: new Set(["board-member"]) },
		});
		expect(can).toHaveBeenCalledWith(
			expect.anything(),
			"core:protocol.edit",
			expect.anything(),
		);
	});

	it("reads with the internal permission alone, without writing", async () => {
		const { deps: d } = deps({ granted: ["core:protocol.read-internal"] });
		expect(await accessOf(d, "user-1", PROTOCOL)).toMatchObject({
			kind: "granted",
			read: true,
			write: false,
		});
	});

	it("grants neither reading nor writing without a permission", async () => {
		const { deps: d } = deps();
		expect(await accessOf(d, "user-1", PROTOCOL)).toMatchObject({
			kind: "granted",
			read: false,
			write: false,
		});
	});

	it("is read-only for a published or publishing protocol", async () => {
		for (const status of ["publishing", "published"]) {
			const { deps: d } = deps({ status, granted: ["core:protocol.edit"] });
			expect(await accessOf(d, "user-1", PROTOCOL)).toMatchObject({
				kind: "granted",
				read: true,
				write: false,
				published: true,
			});
		}
	});

	it("tells the frozen statuses apart", () => {
		expect(isFrozen("publishing")).toBe(true);
		expect(isFrozen("published")).toBe(true);
		expect(isFrozen("draft")).toBe(false);
	});
});
