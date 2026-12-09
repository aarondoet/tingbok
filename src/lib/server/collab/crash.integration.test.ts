import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { afterAll, describe, expect, it } from "vitest";
import { configFor } from "../../../../tests/helpers/db.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import { dbConnectionOptions } from "../config.ts";
import { connect } from "../db/client.ts";
import { migrateDatabase } from "../db/migrate.ts";
import { createCollabStore } from "./store.ts";

/*
 * A writer process appends numbered edits and prints each number once its append has resolved (the
 * acknowledgement). Killed with SIGKILL in the middle of its work, it must leave every acknowledged
 * edit in the log: nothing is acknowledged before its commit, so no acknowledged state is lost.
 */
const database = await useTestDatabase();
const config = configFor(database);
await migrateDatabase(config.db);
const { db, close } = connect(dbConnectionOptions(config.db), 4);
afterAll(close);

const store = createCollabStore({
	database: db,
	bus: { publish: async () => {} },
	jobs: { enqueue: async () => null },
	recordAttribution: async () => {},
});

// raw-sql: a meeting type and one planned protocol for the writer to edit.
const [type] = await database.sql`
	INSERT INTO meeting_type (name, short_name) VALUES ('Board', 'BM') RETURNING id`;
const [protocol] = await database.sql`
	INSERT INTO protocol (slug, type_id) VALUES ('crash-2026-12-10', ${type!.id as string}) RETURNING id`;
const protocolId = protocol!.id as string;

/** The text the writer produces for its first `count` edits. */
const sequence = (count: number) =>
	Array.from({ length: count }, (_, index) => `${index + 1},`).join("");

describe("a writer killed with SIGKILL", () => {
	it(
		"leaves every acknowledged update in the log",
		{ timeout: 120_000 },
		async () => {
			const child = spawn(
				process.execPath,
				["tests/collab/crash-writer.ts", protocolId],
				{
					env: { ...process.env, ...database.env },
					stdio: ["ignore", "pipe", "pipe"],
				},
			);
			let stderr = "";
			child.stderr.on("data", (chunk: Buffer) => {
				stderr += chunk.toString();
			});

			const acknowledged: number[] = [];
			const lines = createInterface({ input: child.stdout });
			lines.on("line", (line) => acknowledged.push(Number(line)));
			const closed = new Promise<void>((resolve) =>
				lines.once("close", resolve),
			);

			// Kill once the writer has been running for a while: its next append is then in flight.
			await waitFor(
				() => acknowledged.length >= 40,
				() => stderr,
			);
			child.kill("SIGKILL");
			await new Promise<void>((resolve) => child.once("exit", () => resolve()));
			await closed;

			expect(child.signalCode).toBe("SIGKILL");
			const lastAcknowledged = Math.max(...acknowledged);
			const { doc } = await store.load(protocolId);
			const loaded = doc.get("t").toString();
			// Everything acknowledged is there, in order. An update that committed but was not acknowledged
			// may be there too, and nothing that was never written.
			expect(loaded.startsWith(sequence(lastAcknowledged))).toBe(true);
			expect(sequence(lastAcknowledged + 1000).startsWith(loaded)).toBe(true);
		},
	);
});

/** Polls `condition` every 20 ms, for at most a minute; fails with the writer's stderr if it never holds. */
async function waitFor(
	condition: () => boolean,
	stderr: () => string,
): Promise<void> {
	for (let attempt = 0; attempt < 3000; attempt += 1) {
		if (condition()) return;
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	throw new Error(
		`The writer did not acknowledge in time. stderr:\n${stderr()}`,
	);
}
