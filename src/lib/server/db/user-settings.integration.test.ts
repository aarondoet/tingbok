import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as v from "valibot";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { db, startDatabase, stopDatabase } from "./index.ts";
import { user, userSetting } from "./schema/index.ts";
import {
	defineUserSetting,
	readUserSetting,
	writeUserSetting,
} from "./user-settings.ts";

const testDatabase = await useTestDatabase();
const config = configFor(testDatabase);
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
afterAll(async () => {
	await stopDatabase();
});

async function addUser(email: string): Promise<string> {
	const [created] = await db()
		.insert(user)
		.values({ name: "Ida", email, locale: "en" })
		.returning({ id: user.id });
	return created!.id;
}

const colour = defineUserSetting(
	"test.colour",
	v.picklist(["red", "blue"]),
	"red",
);

describe("the user settings schema", () => {
	it("declares the cascading foreign key to the user", () => {
		const [key] = getTableConfig(userSetting).foreignKeys;
		expect(key?.reference().foreignTable).toBe(user);
		expect(key?.onDelete).toBe("cascade");
	});
});

describe("user settings", () => {
	it("reads the fallback while nothing is stored", async () => {
		const userId = await addUser("settings-empty@example.org");
		expect(await readUserSetting(db(), userId, colour)).toBe("red");
	});

	it("stores a value per user and raises its version on every write", async () => {
		const userId = await addUser("settings-write@example.org");
		const other = await addUser("settings-other@example.org");
		await writeUserSetting(db(), userId, colour, "blue");
		await writeUserSetting(db(), userId, colour, "red");
		await writeUserSetting(db(), userId, colour, "blue");
		expect(await readUserSetting(db(), userId, colour)).toBe("blue");
		expect(await readUserSetting(db(), other, colour)).toBe("red");
		const row = await db().query.userSetting.findFirst({
			where: { userId, key: "test.colour" },
		});
		expect(row?.version).toBe(3);
	});

	it("refuses to store a value its schema does not accept", async () => {
		const userId = await addUser("settings-refused@example.org");
		await expect(
			writeUserSetting(db(), userId, colour, "green" as never),
		).rejects.toThrow();
		expect(await readUserSetting(db(), userId, colour)).toBe("red");
	});

	it("reads the fallback for a stored value that no longer passes its schema", async () => {
		const userId = await addUser("settings-stale@example.org");
		await db()
			.insert(userSetting)
			.values({ userId, key: "test.colour", value: "green" });
		expect(await readUserSetting(db(), userId, colour)).toBe("red");
	});

	it("removes a user's settings with the user", async () => {
		const userId = await addUser("settings-gone@example.org");
		await writeUserSetting(db(), userId, colour, "blue");
		await db().delete(user).where(eq(user.id, userId));
		const rows = await db().query.userSetting.findMany({
			where: { userId },
		});
		expect(rows).toEqual([]);
	});
});
