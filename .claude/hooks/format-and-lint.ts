/**
 * PostToolUse hook: formats an edited file with Prettier and fixes what ESLint can fix.
 * Remaining lint errors are reported back to the agent (exit code 2).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const LINTED = /\.(ts|js|mjs|cjs|svelte)$/;

if (import.meta.main) {
	const input = JSON.parse(readFileSync(0, "utf8")) as {
		tool_input?: { file_path?: string };
	};
	const path = input.tool_input?.file_path;
	if (path && existsSync(path)) {
		// Prettier skips ignored and unknown files itself.
		spawnSync("npx", ["prettier", "--write", "--ignore-unknown", path], {
			stdio: "ignore",
		});
		if (LINTED.test(path)) {
			const lint = spawnSync(
				"npx",
				["eslint", "--fix", "--no-warn-ignored", path],
				{ encoding: "utf8" },
			);
			if (lint.status !== 0) {
				process.stderr.write(lint.stdout + lint.stderr);
				process.exit(2);
			}
		}
	}
}
