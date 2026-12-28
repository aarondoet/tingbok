import { describe, expect, it } from "vitest";
import { shapeDocument, wholePage } from "./document.ts";

const text = (value: string) => ({ t: "Str", c: value });
const plain = (value: string) => ({ t: "Plain", c: [text(value)] });
const para = (...c: unknown[]) => ({ t: "Para", c });
const div = (name: string, ...c: unknown[]) => ({
	t: "Div",
	c: [["", ["x", name], [["k", "v"]]], c],
});
const span = (name: string, ...c: unknown[]) => ({
	t: "Span",
	c: [["", [name], []], c],
});

const shaped = (...blocks: unknown[]): unknown[] =>
	JSON.parse(shapeDocument(JSON.stringify({ meta: { a: 1 }, blocks }))).blocks;

describe("the document made of an export's page", () => {
	it("keeps what it does not know, and everything beside the blocks", () => {
		const blocks = [
			div("agenda-item", para(text("a"), { t: "Space" }), { t: "Null" }),
			para(span("other", text("b"))),
			{ t: "OrderedList", c: [[1, { t: "Decimal" }], [[plain("c")]]] },
		];
		const document = JSON.stringify({ meta: { title: "T" }, blocks });
		expect(JSON.parse(shapeDocument(document))).toEqual(JSON.parse(document));
	});

	it("drops the heading that repeats the title, and no other", () => {
		const heading = (level: number, value: string) => ({
			t: "Header",
			c: [level, [value, [], []], [text(value)]],
		});
		const shapedWith = (meta: unknown, ...blocks: unknown[]) =>
			JSON.parse(shapeDocument(JSON.stringify({ meta, blocks }))).blocks;
		const rest = [heading(1, "Other"), heading(2, "Board")];
		const title = { t: "MetaInlines", c: [text("Board")] };
		expect(
			shapedWith({ title }, div("head", heading(1, "Board")), ...rest),
		).toEqual([div("head"), ...rest]);
		expect(shapedWith({}, heading(1, "Board"))).toEqual([heading(1, "Board")]);
	});

	it("puts internal parts and their placeholders in a quote, at any depth", () => {
		for (const name of ["internal-part", "internal-placeholder"]) {
			expect(shaped(div("agenda-item", div(name, plain("a"))))).toEqual([
				div("agenda-item", { t: "BlockQuote", c: [plain("a")] }),
			]);
		}
	});

	it("shows a status in bold and the text of a missing image in italics", () => {
		expect(
			shaped(
				para(
					span("task-status", text("Done")),
					span("missing-image", text("Plan")),
				),
			),
		).toEqual([
			para(
				{ t: "Strong", c: [text("Done")] },
				{ t: "Emph", c: [text("Plan")] },
			),
		]);
	});

	it("makes the watermark a bold paragraph", () => {
		expect(shaped(div("watermark", plain("DRAFT"), para(text("x"))))).toEqual([
			{
				t: "Div",
				c: [
					["", [], []],
					[para({ t: "Strong", c: [text("DRAFT")] }), para(text("x"))],
				],
			},
		]);
	});
});

it("lets pandoc read what stands beside the main element", () => {
	expect(
		wholePage('<p>a</p><main class="p">b</main><main>c</main><maine>'),
	).toBe('<p>a</p><div class="p">b</div><div>c</div><maine>');
});
