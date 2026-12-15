import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { db, startDatabase, stopDatabase } from "../db/index.ts";
import { group, user, userGroup } from "../db/schema/index.ts";
import { MAX_USER_SEARCH, userDirectory } from "./directory.ts";

const testDatabase = await useTestDatabase();
await startDatabase(configFor(testDatabase), {
	log: { info: () => {}, fatal: () => {} },
});
afterAll(stopDatabase);

async function addUser(values: {
	name: string;
	email: string;
	username?: string;
}): Promise<string> {
	const [created] = await db()
		.insert(user)
		.values({ locale: "de", ...values })
		.returning({ id: user.id });
	return created!.id;
}

describe("the user directory", () => {
	it("gives an account without anything the plugin has no use for", async () => {
		const id = await addUser({
			name: "Ida Directory",
			email: "ida@dir.example",
			username: "ida",
		});
		expect(await userDirectory().get(id)).toEqual({
			id,
			username: "ida",
			name: "Ida Directory",
			email: "ida@dir.example",
			locale: "de",
		});
	});

	it("omits the username of an account that has none and answers undefined for an unknown id", async () => {
		const id = await addUser({ name: "No Name", email: "nn@dir.example" });
		expect(await userDirectory().get(id)).toEqual({
			id,
			name: "No Name",
			email: "nn@dir.example",
			locale: "de",
		});
		expect(
			await userDirectory().get("00000000-0000-7000-8000-000000000001"),
		).toBeUndefined();
	});

	it("searches name, username and email case-insensitively, ordered by name", async () => {
		await addUser({ name: "Zed Findme", email: "zed@find.example" });
		await addUser({
			name: "Amy Other",
			email: "amy@find.example",
			username: "findme-amy",
		});
		const found = await userDirectory().search("FINDME");
		expect(found.map((entry) => entry.name)).toEqual([
			"Amy Other",
			"Zed Findme",
		]);
		expect(
			(await userDirectory().search("@find.example")).map((u) => u.name),
		).toEqual(["Amy Other", "Zed Findme"]);
	});

	it("matches wildcards as plain text and answers nothing for a blank query", async () => {
		await addUser({ name: "100% Wild", email: "wild@wild.example" });
		expect((await userDirectory().search("100%")).map((u) => u.name)).toEqual([
			"100% Wild",
		]);
		expect(await userDirectory().search("_ild")).toEqual([]);
		expect(await userDirectory().search("   ")).toEqual([]);
	});

	it("lists accounts in id order, page by page", async () => {
		const first = await userDirectory().list({ limit: 2 });
		expect(first).toHaveLength(2);
		const second = await userDirectory().list({
			after: first[1]!.id,
			limit: 2,
		});
		expect(second[0]!.id > first[1]!.id).toBe(true);
		const ids = (await userDirectory().list({ limit: 5000 })).map((u) => u.id);
		expect(ids).toEqual([...ids].sort());
		expect(await userDirectory().list({ limit: 0 })).toHaveLength(1);
	});

	it("limits the result, to ten by default and to the maximum at most", async () => {
		for (let n = 0; n < 12; n++) {
			await addUser({ name: `Many ${n}`, email: `many${n}@many.example` });
		}
		expect(await userDirectory().search("many.example")).toHaveLength(10);
		expect(
			await userDirectory().search("many.example", { limit: 3 }),
		).toHaveLength(3);
		expect(
			await userDirectory().search("many.example", { limit: 0 }),
		).toHaveLength(1);
		expect(
			await userDirectory().search("many.example", { limit: 1000 }),
		).toHaveLength(12);
		expect(MAX_USER_SEARCH).toBe(50);
	});

	it("lists the accounts in any of the given groups, each once, and none for no groups", async () => {
		const board = await addUser({
			name: "Gina Board",
			email: "gina@grp.example",
		});
		const staff = await addUser({
			name: "Hal Staff",
			email: "hal@grp.example",
		});
		await addUser({ name: "Ivo Nobody", email: "ivo@grp.example" });
		const [boardGroup] = await db()
			.insert(group)
			.values({ name: "board-grp" })
			.returning({ id: group.id });
		const [staffGroup] = await db()
			.insert(group)
			.values({ name: "staff-grp" })
			.returning({ id: group.id });
		await db()
			.insert(userGroup)
			.values([
				{ userId: board, groupId: boardGroup!.id },
				{ userId: board, groupId: staffGroup!.id },
				{ userId: staff, groupId: staffGroup!.id },
			]);
		const directory = userDirectory();
		const found = await directory.withGroups(["board-grp", "staff-grp"]);
		expect(found).toEqual([board, staff].sort());
		expect(await directory.withGroups(["board-grp"])).toEqual([board]);
		expect(await directory.withGroups(["unknown-grp"])).toEqual([]);
		expect(await directory.withGroups([])).toEqual([]);
	});
});
