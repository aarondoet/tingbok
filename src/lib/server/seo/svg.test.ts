import { describe, expect, it } from "vitest";
import { sanitizeSvg, SvgRejectedError } from "./svg.ts";

const wrap = (inner: string, attrs = "") =>
	`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"${attrs}>${inner}</svg>`;

describe("sanitizeSvg", () => {
	it("keeps shapes, gradients and text", () => {
		const input = `<?xml version="1.0"?><!-- c -->${wrap(
			`<defs><linearGradient id="a"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="5" height="5" fill="url(#a)"/><text x="1">A &amp; B</text><title>t</title>`,
		)}`;
		const output = sanitizeSvg(input);
		expect(output).toBe(
			wrap(
				`<defs><linearGradient id="a"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect width="5" height="5" fill="url(#a)"/><text x="1">A &amp; B</text><title>t</title>`,
			),
		);
	});

	it("drops scripts, foreign objects, styles, images, links and their content", () => {
		const output = sanitizeSvg(
			wrap(
				`<script>alert(1)</script><foreignObject><div>x<b>y</b></div></foreignObject><style>*{}</style><image href="https://e.test/x.png"/><a href="javascript:alert(1)"><rect width="1" height="1"/></a><circle r="1"/>`,
			),
		);
		expect(output).toBe(wrap(`<circle r="1"/>`));
	});

	it("drops event handlers, external references and unsafe values", () => {
		const output = sanitizeSvg(
			wrap(
				`<rect onclick="x()" ONLOAD="x()" width="1" fill="url(https://e.test/a)" style="fill:url(#a);" stroke="javascript:alert(1)" class="a&#x6a;b"/><use href="https://e.test/a.svg#x"/><use xlink:href="#ok" xmlns:evil="http://e.test"/>`,
				` onload="x()" xmlns:xlink="http://www.w3.org/1999/xlink"`,
			),
		);
		expect(output).not.toMatch(/onclick|onload|e\.test|javascript|evil/i);
		expect(output).toContain('<use xlink:href="#ok"/>');
		expect(output).toContain('style="fill:url(#a);"');
		expect(output).toContain('width="1"');
	});

	it("keeps attributes without a namespace attack and drops odd names and bare attributes", () => {
		const output = sanitizeSvg(
			wrap(`<rect hidden width="1" xmlns="http://evil.test" data-x="1"/>`),
		);
		expect(output).toBe(wrap(`<rect width="1" data-x="1"/>`));
	});

	it("rejects what it cannot make safe", () => {
		for (const bad of [
			`<!DOCTYPE svg [<!ENTITY a "b">]>${wrap("")}`,
			`<div></div>`,
			`<svg><g></svg>`,
			`<svg><rect></svg>`,
			`<svg`,
			``,
			wrap(`<text>&bad;</text>`),
		]) {
			expect(() => sanitizeSvg(bad), bad).toThrow(SvgRejectedError);
		}
	});

	it("ignores text outside text elements and escapes a stray greater-than", () => {
		expect(sanitizeSvg(wrap(`stray<text>a > b</text>`))).toBe(
			wrap(`<text>a &gt; b</text>`),
		);
	});
});

describe("sanitizeSvg edge cases", () => {
	it("drops a wrong xlink namespace, odd attribute names and trailing text", () => {
		const output = sanitizeSvg(
			`<svg xmlns:xlink="http://e.test/x"><rect a.b="1" width="1"/></svg>trailing`,
		);
		expect(output).toBe(`<svg><rect width="1"/></svg>`);
	});

	it("rejects a root element that is not svg", () => {
		expect(() => sanitizeSvg(`<rect width="1"/>`)).toThrow(SvgRejectedError);
	});
});
