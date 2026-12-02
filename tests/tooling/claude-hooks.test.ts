import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isGenerated } from "../../.claude/hooks/guard-generated.ts";

const root = process.cwd();

describe("guard-generated hook", () => {
	it.each([
		"src/lib/i18n/generated/en.ts",
		"src/plugins/builtin/todos/i18n.gen.ts",
		"drizzle/20261202000000_init/snapshot.json",
		"CHANGELOG.md",
		"package-lock.json",
	])("blocks %s", (file) => {
		expect(isGenerated(`${root}/${file}`, root)).toBe(true);
	});

	it.each([
		"src/lib/server/config.ts",
		"drizzle/0001_init/migration.sql",
		"docs/CHANGELOG-notes.md",
	])("allows %s", (file) => {
		expect(isGenerated(`${root}/${file}`, root)).toBe(false);
	});

	it("exits with 2 and a message for a generated file", () => {
		const run = (file: string) =>
			spawnSync("node", [".claude/hooks/guard-generated.ts"], {
				input: JSON.stringify({ tool_input: { file_path: `${root}/${file}` } }),
				env: { ...process.env, CLAUDE_PROJECT_DIR: root },
				encoding: "utf8",
			});
		const blocked = run("drizzle/20261202000000_init/snapshot.json");
		expect(blocked.status).toBe(2);
		expect(blocked.stderr).toContain(
			"drizzle/20261202000000_init/snapshot.json is generated",
		);
		expect(run("src/lib/a.ts").status).toBe(0);
	});
});

describe(".claude/settings.json", () => {
	const settings = JSON.parse(
		readFileSync(".claude/settings.json", "utf8"),
	) as {
		hooks: Record<string, { hooks: { command: string }[] }[]>;
	};

	it("runs hook scripts that exist", () => {
		const commands = Object.values(settings.hooks).flatMap((entries) =>
			entries.flatMap((entry) => entry.hooks.map((hook) => hook.command)),
		);
		for (const command of commands) {
			const script = command.match(/\.claude\/hooks\/[\w-]+\.ts/)![0];
			expect(() => readFileSync(script)).not.toThrow();
		}
	});
});
