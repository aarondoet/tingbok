/*
 * The Markdown of a record's summary (`DatasetDefinition.summarize`): a heading and one line per field. The
 * values come from users, so they are escaped: a text cannot add a heading, a link or an entry of its own.
 */

/** A field of a summary: its label and its value. An absent or empty value is left out. */
export type SummaryField = readonly [
	label: string,
	value: string | number | null | undefined,
];

/** A text as one line of Markdown that shows exactly this text. */
export function summaryText(text: string): string {
	return text
		.replace(/\s+/g, " ")
		.trim()
		.replace(/[\\`*_[\]<>#|~&!]/g, "\\$&");
}

/** The section of one record: a heading of the third level and its fields as a list. */
export function summarySection(
	title: string,
	fields: readonly SummaryField[],
): string {
	const lines = fields.flatMap(([label, value]) =>
		value === null || value === undefined || value === ""
			? []
			: [`- **${summaryText(label)}:** ${summaryText(String(value))}`],
	);
	return [
		`### ${summaryText(title)}`,
		...(lines.length > 0 ? ["", ...lines] : []),
	].join("\n");
}
