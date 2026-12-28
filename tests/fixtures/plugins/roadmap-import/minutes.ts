/*
 * The minutes in a Markdown file: its front matter, one `key: value` per line, and the text below it. A real import
 * would read the front matter with a YAML library.
 */
import { Temporal } from "@tingbok/plugin-sdk/time";

export interface Minutes {
	date: Temporal.PlainDate | Temporal.PlainDateTime;
	frontMatter: Record<string, string>;
	markdown: string;
}

/** The minutes of a file; `undefined` when it names no date of its meeting. */
export function minutesOf(text: string): Minutes | undefined {
	const [, head = "", markdown = ""] =
		/^---\r?\n(.*?)\r?\n---\r?\n(.*)$/s.exec(text) ?? [];
	const { date, ...frontMatter } = Object.fromEntries(
		[...head.matchAll(/^(\w+):\s*"?(.*?)"?\s*$/gm)].map(([, key, value]) => [
			key!,
			value!,
		]),
	);
	if (date === undefined) return undefined;
	try {
		return {
			date: /\d[T ]\d/.test(date)
				? Temporal.PlainDateTime.from(date.replace(" ", "T"))
				: Temporal.PlainDate.from(date),
			frontMatter,
			markdown: markdown.trimStart(),
		};
	} catch {
		return undefined;
	}
}
