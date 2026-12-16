/*
 * The example plugins of `tests/fixtures/plugins/example-*` import their messages from the generated
 * `i18n.gen.js`, which compiles plugin keys only in builds that list the plugin. The tests that load a
 * sample replace that module with message references named after the sample's real keys (`vi.mock`),
 * so the manifest's titles and the page texts are references, not text.
 */
import type { I18nKey } from "#lib/i18n/runtime.ts";

/** A message reference as the generated modules export them: a function with its key. */
export function messageReference(key: string): I18nKey {
	return Object.assign(() => key, {
		key,
		parts: () => [key],
	}) as unknown as I18nKey;
}

/** The `m` object of a sample's generated module: one reference per short key, prefixed as the build does. */
export function sampleMessages(prefix: string, names: readonly string[]) {
	return {
		m: Object.fromEntries(
			names.map((name) => [name, messageReference(`${prefix}${name}`)]),
		),
	};
}

/**
 * The `m` object of a plugin whose components render real English text in a component test: each message
 * is a function that fills `{$name}` placeholders (with or without a `:function`) from its parameters, like the compiled one does.
 */
export function englishMessages(texts: Record<string, string>) {
	return {
		m: Object.fromEntries(
			Object.entries(texts).map(([key, text]) => [
				key,
				Object.assign(
					(params: Record<string, unknown> = {}) =>
						text.replace(/\{\$(\w+)(?: :\w+)?\}/g, (_match, name: string) =>
							String(params[name] ?? ""),
						),
					{ key: `plugin_builtin_people_${key}` },
				),
			]),
		),
	};
}
