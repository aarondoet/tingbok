import { describe, expect, it } from "vitest";
import { FakeClock } from "../../../../tests/helpers/clock.ts";
import { StorageError } from "./errors.ts";
import { reserveStoredFile } from "./stored-file.ts";

describe("reserveStoredFile", () => {
	it("fails when the database returns no row for the reservation", async () => {
		const database = {
			insert: () => ({
				values: () => ({ returning: async () => [] }),
			}),
		} as never;
		const clock = new FakeClock("2026-06-01T09:00:00Z");
		await expect(
			reserveStoredFile(
				{
					database,
					storage: {} as never,
					pendingGraceSeconds: 60,
					clock: clock.now,
				},
				{ kind: "attachment", mime: "application/pdf" },
			),
		).rejects.toBeInstanceOf(StorageError);
	});
});
