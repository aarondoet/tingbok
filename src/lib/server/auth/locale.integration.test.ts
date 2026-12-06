import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { db, startDatabase, stopDatabase } from "../db/index.ts";
import { user } from "../db/schema/index.ts";
import { localeOf, setUserLocale } from "./locale.ts";

const testDatabase = await useTestDatabase();
await startDatabase(configFor(testDatabase), {
	log: { info: () => {}, fatal: () => {} },
});
afterAll(stopDatabase);

async function addUser(email: string, locale: string): Promise<string> {
	const [created] = await db()
		.insert(user)
		.values({ name: "Ida", email, locale })
		.returning({ id: user.id });
	return created!.id;
}

describe("localeOf", () => {
	it("reads a user's saved locale from the database", async () => {
		const userId = await addUser("locale-of@example.org", "de");
		expect(await localeOf(userId)).toBe("de");
	});

	it("rejects a user ID that does not exist", async () => {
		await expect(
			localeOf("00000000-0000-7000-8000-000000000001"),
		).rejects.toThrow("User not found");
	});
});

describe("setUserLocale", () => {
	it("updates only the addressed user's locale in the caller's transaction", async () => {
		const ida = await addUser("locale-update@example.org", "en");
		const max = await addUser("locale-other@example.org", "de");
		await db().transaction((tx) => setUserLocale(tx, ida, "fr"));
		expect(await localeOf(ida)).toBe("fr");
		expect(await localeOf(max)).toBe("de");
	});

	it("rolls back the locale change with the caller's transaction", async () => {
		const userId = await addUser("locale-rollback@example.org", "en");
		await expect(
			db().transaction(async (tx) => {
				await setUserLocale(tx, userId, "de");
				throw new Error("the form failed");
			}),
		).rejects.toThrow("the form failed");
		expect(await localeOf(userId)).toBe("en");
	});
});
