import { inspect } from "node:util";
import { describe, expect, it } from "vitest";
import { resolveSecret, Secret, SecretError } from "./secret.ts";

const files = (entries: Record<string, string | Error>) => (path: string) => {
	const entry = entries[path];
	if (entry instanceof Error) throw entry;
	return entry;
};
const eacces = Object.assign(new Error("denied"), { code: "EACCES" });

describe("Secret", () => {
	it("never prints its value", () => {
		const secret = new Secret("hunter2");
		expect(secret.reveal()).toBe("hunter2");
		expect(String(secret)).toBe("[redacted]");
		expect(`${secret}`).toBe("[redacted]");
		expect(JSON.stringify({ secret })).toBe('{"secret":"[redacted]"}');
		expect(inspect({ secret })).not.toContain("hunter2");
	});
});

describe("resolveSecret", () => {
	const none = files({});

	it("takes the variable itself", () => {
		expect(
			resolveSecret(
				"MY_SECRET",
				{ value: "1234", file: undefined },
				"/run/secrets",
				none,
			),
		).toEqual({
			value: "1234",
			source: { kind: "env", variable: "MY_SECRET" },
		});
	});

	it("reads NAME_FILE and removes exactly one trailing newline", () => {
		const read = files({ "/home/secret.txt": " 1234 \n\n" });
		expect(
			resolveSecret(
				"MY_SECRET",
				{ value: undefined, file: "/home/secret.txt" },
				"/run/secrets",
				read,
			),
		).toEqual({
			value: " 1234 \n",
			source: {
				kind: "file",
				variable: "MY_SECRET_FILE",
				path: "/home/secret.txt",
			},
		});
	});

	it("keeps a file without a trailing newline as it is", () => {
		const read = files({ "/s": "abc" });
		expect(
			resolveSecret("X", { value: undefined, file: "/s" }, "/run/secrets", read)
				.value,
		).toBe("abc");
	});

	it("finds a Docker or Kubernetes secret in lower case or as written", () => {
		const lower = files({ "/run/secrets/my_secret": "lower\n" });
		expect(
			resolveSecret(
				"MY_SECRET",
				{ value: undefined, file: undefined },
				"/run/secrets",
				lower,
			),
		).toEqual({
			value: "lower",
			source: { kind: "secrets-dir", path: "/run/secrets/my_secret" },
		});
		const written = files({ "/var/run/MY_SECRET": "written" });
		expect(
			resolveSecret(
				"MY_SECRET",
				{ value: undefined, file: undefined },
				"/var/run",
				written,
			).source,
		).toEqual({
			kind: "secrets-dir",
			path: "/var/run/MY_SECRET",
		});
	});

	it("prefers the variable and _FILE over the secrets directory", () => {
		const read = files({ "/run/secrets/my_secret": "dir", "/f": "file" });
		expect(
			resolveSecret(
				"MY_SECRET",
				{ value: "env", file: undefined },
				"/run/secrets",
				read,
			).value,
		).toBe("env");
		expect(
			resolveSecret(
				"MY_SECRET",
				{ value: undefined, file: "/f" },
				"/run/secrets",
				read,
			).value,
		).toBe("file");
	});

	it("is unset when nothing provides it", () => {
		expect(
			resolveSecret(
				"MY_SECRET",
				{ value: undefined, file: undefined },
				"/run/secrets",
				none,
			),
		).toEqual({
			value: undefined,
			source: { kind: "unset" },
		});
	});

	it("refuses the variable and _FILE together, naming both", () => {
		expect(() =>
			resolveSecret(
				"MY_SECRET",
				{ value: "a", file: "/f" },
				"/run/secrets",
				none,
			),
		).toThrow(
			new SecretError(
				"MY_SECRET and MY_SECRET_FILE are both set; set only one of them",
			),
		);
	});

	it("fails for a missing, unreadable or empty file without printing content", () => {
		expect(() =>
			resolveSecret("S", { value: undefined, file: "/missing" }, "/d", none),
		).toThrow("S_FILE points to /missing, which does not exist");
		expect(() =>
			resolveSecret(
				"S",
				{ value: undefined, file: "/locked" },
				"/d",
				files({ "/locked": eacces }),
			),
		).toThrow("S_FILE: cannot read /locked (EACCES)");
		expect(() =>
			resolveSecret(
				"S",
				{ value: undefined, file: "/empty" },
				"/d",
				files({ "/empty": "\n" }),
			),
		).toThrow("S_FILE: /empty is empty");
		expect(() =>
			resolveSecret(
				"S",
				{ value: undefined, file: undefined },
				"/d",
				files({ "/d/s": "" }),
			),
		).toThrow("S: /d/s is empty");
		expect(() =>
			resolveSecret(
				"S",
				{ value: undefined, file: "/odd" },
				"/d",
				files({ "/odd": new Error("odd") }),
			),
		).toThrow("S_FILE: cannot read /odd (unknown error)");
	});
});
