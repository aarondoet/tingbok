import { describe, expect, expectTypeOf, it } from "vitest";
import type { I18nKey } from "../i18n/types.ts";
import {
	LEVELS,
	type OwnPermissionId,
	type PermissionDef,
	type PermissionId,
	ruleFitsScope,
} from "./permissions.ts";

describe("PermissionDef", () => {
	it("is typed: id, scope, optional rule, label and impliedBy", () => {
		expectTypeOf<PermissionDef["id"]>().toEqualTypeOf<PermissionId>();
		expectTypeOf<PermissionDef["scope"]>().toEqualTypeOf<"global" | "type">();
		expectTypeOf<PermissionDef["label"]>().toEqualTypeOf<I18nKey>();
		expectTypeOf<PermissionDef["impliedBy"]>().toEqualTypeOf<
			readonly PermissionId[] | undefined
		>();
		const neverCalled = (label: I18nKey): PermissionDef[] => [
			// @ts-expect-error: an id needs <ns>:<resource>.<action>
			{ id: "edit", scope: "global", label },
			// @ts-expect-error: the scope is global or type
			{ id: "a:b.c", scope: "local", label },
		];
		expect(neverCalled).toBeTypeOf("function");
	});

	it("types an own permission id by plugin", () => {
		expectTypeOf<"builtin:todos.edit">().toExtend<
			OwnPermissionId<"builtin:todos">
		>();
		expectTypeOf<"builtin:people.edit">().not.toExtend<
			OwnPermissionId<"builtin:todos">
		>();
	});

	it("lists the levels lowest first", () => {
		expect(LEVELS).toEqual(["public", "internal", "editorial", "manage"]);
	});

	it("matches rules to scopes", () => {
		expect(ruleFitsScope({ admin: true }, "global")).toBe(true);
		expect(ruleFitsScope({ authenticated: true }, "type")).toBe(true);
		expect(ruleFitsScope({ level: "manage" }, "type")).toBe(true);
		expect(ruleFitsScope({ level: "manage" }, "global")).toBe(false);
		expect(ruleFitsScope({ anyone: true }, "global")).toBe(true);
		expect(ruleFitsScope({ anyone: true }, "type")).toBe(false);
		expect(ruleFitsScope({ anyType: "internal" }, "global")).toBe(true);
		expect(ruleFitsScope({ anyType: "internal" }, "type")).toBe(false);
	});
});
