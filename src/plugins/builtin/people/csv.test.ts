import { describe, expect, it } from "vitest";
import { parseCsv, writeCsv } from "./csv.ts";
import { decodeCsv, MAX_CSV_ROWS } from "./csv-decode.ts";

const COLUMNS = ["handle", "name", "group_name", "note"] as const;
const read = (text: string) => parseCsv(text, COLUMNS);
const rowsOf = (text: string) => {
	const table = read(text);
	if (!table.ok) throw new Error(table.error);
	return table.rows;
};

describe("decodeCsv", () => {
	const text = "name\nJürgen Größe €";
	const utf16 = (bigEndian: boolean) => {
		const view = new DataView(new ArrayBuffer((text.length + 1) * 2));
		[0xfeff, ...[...text].map((c) => c.charCodeAt(0))].forEach((unit, index) =>
			view.setUint16(index * 2, unit, !bigEndian),
		);
		return new Uint8Array(view.buffer);
	};

	it("reads UTF-8 with and without a byte order mark", () => {
		const encoder = new TextEncoder();
		expect(decodeCsv(encoder.encode(text))).toBe(text);
		expect(decodeCsv(encoder.encode(`\uFEFF${text}`))).toBe(text);
	});

	it("reads UTF-16 in both byte orders", () => {
		expect(decodeCsv(utf16(false))).toBe(text);
		expect(decodeCsv(utf16(true))).toBe(text);
	});

	it("reads Windows-1252 when the bytes are not UTF-8", () => {
		// "Jürgen €" as Excel's plain CSV writes it.
		expect(
			decodeCsv(Uint8Array.of(0x4a, 0xfc, 0x72, 0x67, 0x65, 0x6e, 0x20, 0x80)),
		).toBe("Jürgen €");
	});
});

describe("parseCsv", () => {
	it.each([",", ";", "\t", "|"])("finds the delimiter %j", (delimiter) => {
		expect(
			rowsOf(["handle", "name"].join(delimiter) + `\njane${delimiter}Jane`),
		).toEqual([
			{ row: 2, cells: { handle: "jane", name: "Jane" }, overflow: false },
		]);
	});

	it("is not misled by other separators in the text", () => {
		expect(
			rowsOf("name;note\nJane;a, b, c, d\nJoe;e, f, g, h")[0]!.cells,
		).toEqual({ name: "Jane", note: "a, b, c, d" });
	});

	it("takes the columns in any order and case and names the ones it ignores", () => {
		const table = read("\uFEFFNote,Shoe Size, Group  Name ,\nx,42,Board,");
		expect(table).toEqual({
			ok: true,
			ignored: ["shoe_size"],
			rows: [
				{ row: 2, cells: { note: "x", group_name: "Board" }, overflow: false },
			],
		});
	});

	it("reads quotes, line breaks in cells and every kind of line end", () => {
		for (const end of ["\n", "\r\n", "\r"]) {
			expect(
				rowsOf(
					["name,note", '"Doe, Jane","say ""hi""', 'twice"', "Joe,x"].join(end),
				),
			).toEqual([
				{
					row: 2,
					cells: { name: "Doe, Jane", note: 'say "hi"\ntwice' },
					overflow: false,
				},
				{ row: 3, cells: { name: "Joe", note: "x" }, overflow: false },
			]);
		}
	});

	it("counts rows as a spreadsheet does and skips blank ones", () => {
		expect(rowsOf("name,note\n\n , \nJane").map(({ row }) => row)).toEqual([4]);
	});

	it("notices text in a cell without a column", () => {
		expect(rowsOf("name,note\nJane,a,b")[0]!.overflow).toBe(true);
		expect(rowsOf("name,\nJane,b")[0]!.overflow).toBe(true);
		expect(rowsOf("name,note\nJane,a,,")[0]!.overflow).toBe(false);
	});

	it.each([
		["", { error: "empty" }],
		[" \n ", { error: "empty" }],
		["name,note\n,\n", { error: "empty" }],
		["PK\u0003\u0004\0", { error: "not-text" }],
		["a,b\nc,d", { error: "no-columns" }],
		["name,Name\nc,d", { error: "duplicate-column" }],
		['name,note\nJane,x\n"Joe,y', { error: "malformed", row: 3 }],
		[`name\n${"x\n".repeat(MAX_CSV_ROWS + 1)}`, { error: "too-many-rows" }],
	])("refuses the file %#", (text, failure) => {
		expect(read(text)).toEqual({ ok: false, ...failure });
	});

	it("takes as many rows as the limit", () => {
		expect(rowsOf(`name\n${"x\n".repeat(MAX_CSV_ROWS)}`)).toHaveLength(
			MAX_CSV_ROWS,
		);
	});
});

describe("writeCsv", () => {
	it("writes a byte order mark, a header, quotes and empty cells", () => {
		expect(
			writeCsv(COLUMNS, [{ handle: null, name: "Doe, Jane", note: 'a "b"' }]),
		).toBe('\uFEFFhandle,name,group_name,note\r\n,"Doe, Jane",,"a ""b"""\r\n');
	});

	it("disarms formulas, and reading the file gives the text back", () => {
		const note = "=HYPERLINK(1)\nsecond";
		const file = writeCsv(COLUMNS, [
			{ name: "+49 170", note },
			{ name: "-", note: "@x" },
			{ name: "'quoted'", note: "a-b" },
		]);
		expect(file).toContain("'=HYPERLINK");
		expect(rowsOf(file).map(({ cells }) => cells)).toEqual([
			{ name: "+49 170", note },
			{ name: "-", note: "@x" },
			{ name: "'quoted'", note: "a-b" },
		]);
	});
});
