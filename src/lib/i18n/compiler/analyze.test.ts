import { describe, expect, it } from "vitest";
import { analyze, type AnalysisResult } from "./analyze.ts";

const ok = (result: AnalysisResult) => {
	if (!result.ok) throw new Error(JSON.stringify(result.errors));
	return result.analysis;
};
const errors = (result: AnalysisResult) => (result.ok ? [] : result.errors);
const inputs = (source: string) =>
	Object.fromEntries(
		[...ok(analyze(source)).inputs].map(([name, { fn, selectKeys }]) => [
			name,
			{ fn, keys: [...selectKeys] },
		]),
	);

describe("analyze: inputs", () => {
	it("collects placeholders with and without functions", () => {
		expect(inputs("Hello {$name}, {$n :number}")).toEqual({
			name: { fn: undefined, keys: [] },
			n: { fn: "number", keys: [] },
		});
	});

	it("takes annotations from .input and from later placeholders", () => {
		expect(inputs(".input {$count :integer}\n{{{$count} items}}")).toEqual({
			count: { fn: "integer", keys: [] },
		});
		expect(inputs("{$x} and {$x :number}")).toEqual({
			x: { fn: "number", keys: [] },
		});
		expect(inputs("{$x :number} and {$x}")).toEqual({
			x: { fn: "number", keys: [] },
		});
	});

	it("does not count locals as inputs but follows their sources", () => {
		expect(
			inputs(
				".local $total = {$sum :number}\n.local $label = {|x|}\n{{{$total} {$label}}}",
			),
		).toEqual({ sum: { fn: "number", keys: [] } });
	});

	it("collects option variables and :string select keys", () => {
		expect(
			inputs(
				".input {$kind :string}\n.input {$n :number minimumFractionDigits=$digits}\n.match $kind $n\na one {{A}}\nb * {{B}}\n* * {{other}}",
			),
		).toEqual({
			kind: { fn: "string", keys: ["a", "b"] },
			n: { fn: "number", keys: [] },
			digits: { fn: undefined, keys: [] },
		});
	});

	it("does not collect select keys of selectors that are locals", () => {
		expect(
			inputs(".local $k = {$kind :string}\n.match $k\na {{A}}\n* {{other}}"),
		).toEqual({ kind: { fn: "string", keys: [] } });
	});

	it("accepts expressions without a variable", () => {
		expect(inputs("{|5| :number} {:string}")).toEqual({});
	});
});

describe("analyze: markup", () => {
	it("collects tags with options and whether they wrap content", () => {
		const { markup } = ok(
			analyze("Read {#link href=$url target=|_blank|}the docs{/link}{#br/}"),
		);
		expect(Object.fromEntries(markup)).toEqual({
			link: {
				options: new Map([
					["href", { variable: "url" }],
					["target", {}],
				]),
				children: true,
			},
			br: { options: new Map(), children: false },
		});
		expect(ok(analyze("{#link href=$url}x{/link}")).inputs.get("url")).toEqual({
			fn: undefined,
			selectKeys: new Set(),
		});
	});

	it("requires balanced and properly nested markup", () => {
		expect(errors(analyze("{#b}x"))).toEqual([
			{ message: "unbalanced markup: {#b} is never closed" },
		]);
		expect(errors(analyze("x{/b}"))).toEqual([
			{ message: "unbalanced markup: {/b} closes nothing" },
		]);
		expect(errors(analyze("{#b}{#i}x{/b}{/i}"))).toEqual([
			{ message: "unbalanced markup: {/b} closes {#i}" },
			{ message: "unbalanced markup: {/i} closes {#b}" },
		]);
	});

	it("checks each variant on its own", () => {
		expect(
			errors(
				analyze(
					".input {$n :number}\n.match $n\none {{{#b}x{/b}}}\n* {{{#b}y}}",
				),
			),
		).toEqual([{ message: "unbalanced markup: {#b} is never closed" }]);
	});
});

describe("analyze: errors", () => {
	it("reports syntax errors with their position", () => {
		expect(errors(analyze("Hello {$name"))).toEqual([
			{ message: "syntax error (missing-syntax)", position: 12 },
		]);
	});

	it("reports data model errors", () => {
		expect(errors(analyze(".match $x\n* {{a}}"))).toEqual([
			{ message: "invalid message (missing-selector-annotation)" },
		]);
	});

	it("reports unknown functions and functions that cannot select", () => {
		expect(errors(analyze("{$x :money}"))).toEqual([
			{ message: "unknown function :money" },
		]);
		expect(errors(analyze(".input {$d :date}\n.match $d\n* {{x}}"))).toEqual([
			{ message: ":date cannot select" },
		]);
	});
});
