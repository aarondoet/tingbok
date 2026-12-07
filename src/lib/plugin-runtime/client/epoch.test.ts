import { describe, expect, it, vi } from "vitest";
import { reloadIfStale } from "./epoch.ts";

describe("reloadIfStale", () => {
	it("leaves the page alone while the epoch is the one it was built for", () => {
		const page = { reload: vi.fn() };
		expect(reloadIfStale(4, 4, page)).toBe(false);
		expect(page.reload).not.toHaveBeenCalled();
	});

	it("reloads the page once the epoch has moved on", () => {
		const page = { reload: vi.fn() };
		expect(reloadIfStale(4, 5, page)).toBe(true);
		expect(page.reload).toHaveBeenCalledTimes(1);
	});
});
