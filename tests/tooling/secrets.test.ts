/**
 * Every secret the app reads from the environment can also be given as a file (`NAME_FILE`) or as a
 * mounted Docker or Kubernetes secret (`<SECRETS_DIR>/<name>`), and is documented as a secret
 * (`.claude/rules/code-style.md`, "Configuration").
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { variables } from "../../src/env.ts";
import { SECRET_NAMES } from "../../src/lib/server/config.ts";

/** Names that hold something confidential: a variable named like this must be a secret. */
const LOOKS_SECRET =
	/PASSWORD|PASSPHRASE|SECRET|TOKEN|CREDENTIAL|PRIVATE|_KEY$|_CA$|API_KEY/;
/**
 * Variables that only look secret: the directory of the secret files, and the switches that allow
 * webhook targets, plugins' outgoing requests and the printers on private networks (flags, not credentials).
 */
const NOT_SECRET = new Set([
	"SECRETS_DIR",
	"WEBHOOK_ALLOW_PRIVATE",
	"CALDAV_ALLOW_PRIVATE",
	"PRINTER_ALLOW_PRIVATE",
]);

const declared = Object.keys(variables);
const secrets: readonly string[] = SECRET_NAMES;

describe("secrets", () => {
	it("include every variable whose name says it holds a secret", () => {
		const missing = declared.filter(
			(name) =>
				!name.endsWith("_FILE") &&
				LOOKS_SECRET.test(name) &&
				!NOT_SECRET.has(name) &&
				!secrets.includes(name),
		);
		expect(missing).toEqual([]);
	});

	it("can each be given as the variable or as a file named in NAME_FILE", () => {
		for (const name of secrets) {
			expect(declared, name).toContain(name);
			expect(declared, `${name}_FILE`).toContain(`${name}_FILE`);
		}
	});

	it("are the only variables with a _FILE form", () => {
		const files = declared.filter((name) => name.endsWith("_FILE"));
		expect(files.sort()).toEqual(secrets.map((name) => `${name}_FILE`).sort());
	});

	it("are each marked as a secret in .env.example", () => {
		const lines = readFileSync(".env.example", "utf8").split("\n");
		for (const name of secrets) {
			const at = lines.findIndex((line) =>
				new RegExp(`^#?${name}=`).test(line),
			);
			expect(at, name).toBeGreaterThan(0);
			let comment = "";
			for (let i = at - 1; i >= 0 && lines[i]!.startsWith("#"); i--) {
				if (/^#?[A-Z][A-Z0-9_]*=/.test(lines[i]!)) break;
				comment = `${lines[i]} ${comment}`;
			}
			expect(comment, name).toMatch(/\bsecret\b/);
		}
	});

	it("are each listed among the README's secrets", () => {
		const readme = readFileSync("README.md", "utf8");
		const list = readme.match(/\*\*Secrets\*\* \(([^)]*)\)/)?.[1] ?? "";
		for (const name of secrets) expect(list, name).toContain(`\`${name}\``);
	});
});
