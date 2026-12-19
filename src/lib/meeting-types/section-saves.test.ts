import { describe, expect, it, vi } from "vitest";
import { createSectionSaves } from "./section-saves.ts";

describe("the saves of a meeting type's plugin sections", () => {
	it("runs every registered save, in order, once the type was saved", async () => {
		const sections = createSectionSaves();
		const order: string[] = [];
		sections.register(async () => {
			order.push("first");
			return true;
		});
		sections.register(async () => {
			order.push("second");
			return true;
		});
		await expect(
			sections.saveType(async () => {
				order.push("type");
				return true;
			}),
		).resolves.toBe(true);
		expect(order).toEqual(["type", "first", "second"]);
	});

	it("runs no section save when the type was not saved", async () => {
		const sections = createSectionSaves();
		const save = vi.fn(async () => true);
		sections.register(save);
		await expect(sections.saveType(async () => false)).resolves.toBe(false);
		expect(save).not.toHaveBeenCalled();
	});

	it("goes on with the other sections when one save fails", async () => {
		const sections = createSectionSaves();
		const later = vi.fn(async () => true);
		sections.register(async () => false);
		sections.register(later);
		await expect(sections.saveType(async () => true)).resolves.toBe(true);
		expect(later).toHaveBeenCalledTimes(1);
	});

	it("runs a save only while it is registered", async () => {
		const sections = createSectionSaves();
		const save = vi.fn(async () => true);
		const unregister = sections.register(save);
		unregister();
		unregister();
		await sections.saveType(async () => true);
		expect(save).not.toHaveBeenCalled();
	});
});
