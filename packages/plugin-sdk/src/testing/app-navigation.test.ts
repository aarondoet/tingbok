import { describe, expect, it } from "vitest";
import {
	afterNavigate,
	beforeNavigate,
	goto,
	invalidateAll,
	onNavigate,
} from "./app-navigation.ts";

describe("the navigation stubs", () => {
	it("do nothing that could navigate", async () => {
		await expect(goto()).resolves.toBeUndefined();
		await expect(invalidateAll()).resolves.toBeUndefined();
		expect(beforeNavigate()).toBeUndefined();
		expect(afterNavigate()).toBeUndefined();
		expect(onNavigate()).toBeUndefined();
	});
});
