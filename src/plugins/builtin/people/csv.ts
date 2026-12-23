/*
 * Reading and writing the plugin's CSV files. A file is a header of known column names (in any order and
 * case) and one record per row; a column that is missing and a cell that is empty both mean "not given".
 */
import Papa from "papaparse";
import { MAX_CSV_ROWS } from "./csv-decode.ts";

export const PEOPLE_COLUMNS = [
	"handle",
	"name",
	"kind",
	"email",
	"locale",
	"note",
	"reminders",
	"archived",
] as const;
export const MEMBERSHIP_COLUMNS = [
	"group",
	"group_name",
	"handle",
	"email",
	"name",
	"role",
	"weight",
] as const;

/** Why a file cannot be read at all. */
export const CSV_FILE_ERRORS = [
	"empty",
	"not-text",
	"no-columns",
	"duplicate-column",
	"malformed",
	"too-many-rows",
] as const;
export type CsvFileError = (typeof CSV_FILE_ERRORS)[number];

export type CsvRow<Column extends string> = {
	/** The row as a spreadsheet counts it: the header is row 1. */
	row: number;
	/** The cells that are not empty. */
	cells: Partial<Record<Column, string>>;
	/** Whether the row has text in a cell without a column name, as after a separator that is not quoted. */
	overflow: boolean;
};

export type CsvTable<Column extends string> =
	| {
			ok: true;
			/** Columns of the file that the import does not know, and ignores. */
			ignored: string[];
			rows: CsvRow<Column>[];
	  }
	| { ok: false; error: CsvFileError; row?: number };

const DELIMITERS = [",", ";", "\t", "|"];
/**
 * The first characters that make a spreadsheet run a cell as a formula. The parser's own pattern
 * (`escapeFormulae: true`) misses cells with line breaks.
 */
const FORMULA = /^[=+\-@\t\r]/;
/** The apostrophe the export puts before such a cell. */
const GUARD = /^'(?=[=+\-@\t\r])/;

const parse = (text: string, delimiter: string, preview = 0) =>
	Papa.parse<string[]>(text, { delimiter, newline: "\n", preview });

const columnName = (cell: string) =>
	cell.trim().toLowerCase().replace(/\s+/g, "_");

/** A cell without the spaces around it and without the apostrophe the export puts before a formula. */
const cleaned = (cell: string) => cell.trim().replace(GUARD, "").trim();

/**
 * Reads a file with some of these columns. The delimiter is the one that finds the most known names in the
 * header, so text with commas in a file separated by semicolons does not mislead it.
 */
export function parseCsv<Column extends string>(
	text: string,
	columns: readonly Column[],
): CsvTable<Column> {
	if (text.includes("\0")) return { ok: false, error: "not-text" };
	if (text.trim() === "") return { ok: false, error: "empty" };
	const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");

	const isColumn = (name: string): name is Column =>
		(columns as readonly string[]).includes(name);
	const headers = DELIMITERS.map((delimiter) => {
		const names = parse(normalized, delimiter, 1).data[0]!.map(columnName);
		return { delimiter, names, known: names.filter(isColumn) };
	});
	const best = headers.reduce((a, b) =>
		b.known.length > a.known.length ? b : a,
	);
	if (best.known.length === 0) return { ok: false, error: "no-columns" };
	if (new Set(best.known).size < best.known.length) {
		return { ok: false, error: "duplicate-column" };
	}

	const { data, errors } = parse(normalized, best.delimiter);
	if (errors.length > 0) {
		return { ok: false, error: "malformed", row: errors[0]!.row! + 1 };
	}
	const rows: CsvRow<Column>[] = [];
	for (const [index, record] of data.entries()) {
		const values = record.map(cleaned);
		if (index === 0 || values.every((value) => value === "")) continue;
		const cells: Partial<Record<Column, string>> = {};
		for (const [position, name] of best.names.entries()) {
			const value = values[position];
			if (isColumn(name) && value) cells[name] = value;
		}
		rows.push({
			row: index + 1,
			cells,
			overflow: values.some((value, at) => value !== "" && !best.names[at]),
		});
	}
	if (rows.length === 0) return { ok: false, error: "empty" };
	if (rows.length > MAX_CSV_ROWS) return { ok: false, error: "too-many-rows" };
	return {
		ok: true,
		ignored: best.names.filter((name) => name !== "" && !isColumn(name)),
		rows,
	};
}

/**
 * Writes a file: UTF-8 with a byte order mark, so that Excel reads the umlauts, commas between the cells,
 * and an apostrophe before a cell that a spreadsheet would run as a formula (the import removes it).
 */
export function writeCsv<Column extends string>(
	columns: readonly Column[],
	rows: readonly Partial<Record<Column, string | null>>[],
): string {
	const lines = [
		[...columns],
		...rows.map((row) => columns.map((column) => row[column] ?? "")),
	];
	return `\uFEFF${Papa.unparse(lines, { escapeFormulae: FORMULA, newline: "\r\n" })}\r\n`;
}
