import * as v from "valibot";
import { beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ value: undefined as unknown }));

vi.mock("svelte", async (importOriginal) => ({
	...(await importOriginal<typeof import("svelte")>()),
	getContext: () => context.value,
}));

const {
	CLAIMS_CONTEXT,
	clientFrontMatterClaims,
	clientSyntaxRegistry,
	frontMatterClaims,
	syntaxRegistry,
	SYNTAX_CONTEXT,
} = await import("./syntax.ts");

describe("the browser's syntax registry", () => {
	beforeEach(() => {
		context.value = undefined;
	});

	it("has the registrations of the enabled plugins, and is core alone without any", () => {
		expect(clientSyntaxRegistry([]).registrations).toEqual([]);
		const withPeople = clientSyntaxRegistry(["builtin:people"]);
		expect(withPeople.registrations.map((item) => item.pluginId)).toEqual([
			"builtin:people",
		]);
		// The same ids give the same object, so the editors' schema is built once.
		expect(clientSyntaxRegistry(["builtin:people"])).toBe(withPeople);
		expect(clientSyntaxRegistry([])).not.toBe(withPeople);
	});

	it("is the registry the root layout provides", () => {
		const registry = clientSyntaxRegistry([]);
		context.value = registry;
		expect(syntaxRegistry()).toBe(registry);
		expect(typeof SYNTAX_CONTEXT).toBe("symbol");
	});

	it("refuses to parse without a provided registry", () => {
		expect(() => syntaxRegistry()).toThrow(
			"The syntax registry is not provided by the root layout",
		);
	});

	it("has the front-matter keys of the enabled plugins that declare them", () => {
		expect(clientFrontMatterClaims([])).toEqual([]);
		const claims = clientFrontMatterClaims(["builtin:attendance"]);
		expect(claims.map((claim) => claim.pluginId)).toEqual([
			"builtin:attendance",
		]);
		expect(Object.keys(claims[0]!.keys)).toEqual(["attendees"]);
		// A protocol without attendance has no such key, and that must not make its front matter invalid.
		expect(v.safeParse(claims[0]!.keys.attendees!, undefined).success).toBe(
			true,
		);
		// A plugin that declares no key claims nothing.
		expect(clientFrontMatterClaims(["builtin:people"])).toEqual([]);
	});

	it("gives the claims the root layout provides, and none without them", () => {
		expect(frontMatterClaims()).toEqual([]);
		const claims = clientFrontMatterClaims(["builtin:attendance"]);
		context.value = claims;
		expect(frontMatterClaims()).toBe(claims);
		expect(typeof CLAIMS_CONTEXT).toBe("symbol");
	});
});
