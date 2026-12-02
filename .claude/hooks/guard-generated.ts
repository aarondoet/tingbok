/**
 * PreToolUse hook: blocks edits to generated files, which are never edited by hand.
 * Reads the tool call as JSON on stdin; exit code 2 blocks it and shows the message to the agent.
 */
import { readFileSync } from "node:fs";
import { relative } from "node:path";

const GENERATED = [
	/^src\/lib\/i18n\/generated\//,
	/(^|\/)i18n\.gen\.[^/]+$/,
	/^drizzle\/[^/]+\/snapshot\.json$/,
	/^CHANGELOG\.md$/,
	/^package-lock\.json$/,
];

export function isGenerated(path: string, projectDir: string): boolean {
	const file = relative(projectDir, path).split("\\").join("/");
	return GENERATED.some((pattern) => pattern.test(file));
}

if (import.meta.main) {
	const input = JSON.parse(readFileSync(0, "utf8")) as {
		tool_input?: { file_path?: string };
	};
	const path = input.tool_input?.file_path;
	const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
	if (path && isGenerated(path, projectDir)) {
		process.stderr.write(
			`${relative(projectDir, path)} is generated; change its source or rerun its generator instead (see .claude/rules/code-style.md).\n`,
		);
		process.exit(2);
	}
}
