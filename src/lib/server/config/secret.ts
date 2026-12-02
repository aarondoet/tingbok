import { join } from "node:path";

const REDACTED = "[redacted]";

/**
 * A secret configuration value. It prints as `[redacted]` everywhere (string conversion, JSON,
 * `console.log`, error messages), so it cannot leak by accident; `reveal()` returns the value.
 */
export class Secret<T = string> {
	readonly #value: T;

	constructor(value: T) {
		this.#value = value;
	}

	reveal(): T {
		return this.#value;
	}

	toString(): string {
		return REDACTED;
	}

	toJSON(): string {
		return REDACTED;
	}

	[Symbol.for("nodejs.util.inspect.custom")](): string {
		return REDACTED;
	}
}

/** Where a secret came from, for `config:check` (never the value). */
export type SecretSource =
	| { kind: "env"; variable: string }
	| { kind: "file"; variable: string; path: string }
	| { kind: "secrets-dir"; path: string }
	| { kind: "unset" };

export type ResolvedSecret = {
	value: string | undefined;
	source: SecretSource;
};

/** Reads a file; returns undefined when it does not exist, throws for any other failure. */
export type ReadSecretFile = (path: string) => string | undefined;

export class SecretError extends Error {}

/**
 * Resolves the secret `name` from, in this order:
 * 1. the variable `name` itself,
 * 2. a file named by `name_FILE`,
 * 3. a file `<secretsDir>/<name in lower case>` or `<secretsDir>/<name as written>` (Docker and
 *    Kubernetes secrets).
 * Setting both `name` and `name_FILE` is an error. A named or found file that cannot be read or is
 * empty is an error naming the variable and the path, never the content. Exactly one trailing
 * newline is removed from file contents; nothing else is trimmed.
 */
export function resolveSecret(
	name: string,
	values: { value: string | undefined; file: string | undefined },
	secretsDir: string,
	readFile: ReadSecretFile,
): ResolvedSecret {
	if (values.value !== undefined && values.file !== undefined) {
		throw new SecretError(
			`${name} and ${name}_FILE are both set; set only one of them`,
		);
	}
	if (values.value !== undefined) {
		return { value: values.value, source: { kind: "env", variable: name } };
	}
	if (values.file !== undefined) {
		const content = read(`${name}_FILE`, values.file, readFile);
		if (content === undefined) {
			throw new SecretError(
				`${name}_FILE points to ${values.file}, which does not exist`,
			);
		}
		return {
			value: content,
			source: { kind: "file", variable: `${name}_FILE`, path: values.file },
		};
	}
	for (const fileName of new Set([name.toLowerCase(), name])) {
		const path = join(secretsDir, fileName);
		const content = read(name, path, readFile);
		if (content !== undefined) {
			return { value: content, source: { kind: "secrets-dir", path } };
		}
	}
	return { value: undefined, source: { kind: "unset" } };
}

function read(
	variable: string,
	path: string,
	readFile: ReadSecretFile,
): string | undefined {
	let content: string | undefined;
	try {
		content = readFile(path);
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code ?? "unknown error";
		throw new SecretError(`${variable}: cannot read ${path} (${code})`);
	}
	if (content === undefined) return undefined;
	const value = content.endsWith("\n") ? content.slice(0, -1) : content;
	if (value === "") throw new SecretError(`${variable}: ${path} is empty`);
	return value;
}
