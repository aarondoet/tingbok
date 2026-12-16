import { beforeEach, describe, expect, it, vi } from "vitest";

const context = vi.hoisted(() => ({ value: undefined as unknown }));

vi.mock("svelte", async (importOriginal) => ({
	...(await importOriginal<typeof import("svelte")>()),
	getContext: () => context.value,
}));

const { clientSyntaxRegistry, syntaxRegistry, SYNTAX_CONTEXT } =
	await import("./syntax.ts");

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
});
