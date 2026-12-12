/*
 * Sanitising an uploaded SVG (§10.9): the favicon is served from this origin, so nothing in it may run
 * or fetch. The SVG is parsed with a small tokenizer and written again from an allow-list of elements
 * and attributes: no scripts, event handlers, `foreignObject`, `style` elements, images or external
 * references. What cannot be read safely (a DOCTYPE or entity declaration, mismatched tags, a root that
 * is not `svg`) is rejected, never stored.
 */

export class SvgRejectedError extends Error {
	override name = "SvgRejectedError";
}

const ELEMENTS = [
	"svg",
	"g",
	"defs",
	"symbol",
	"use",
	"path",
	"rect",
	"circle",
	"ellipse",
	"line",
	"polyline",
	"polygon",
	"linearGradient",
	"radialGradient",
	"stop",
	"clipPath",
	"mask",
	"pattern",
	"text",
	"tspan",
	"title",
	"desc",
];
const CANONICAL = new Map(ELEMENTS.map((name) => [name.toLowerCase(), name]));
const TEXT_PARENTS = new Set(["text", "tspan", "title", "desc"]);

const TAG = /<\/?[A-Za-z](?:"[^"]*"|'[^']*'|[^>"'])*>/y;
const NAMED_ENTITY = /&(?:amp|lt|gt|quot|apos);/g;
const ATTRIBUTE =
	/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')|([A-Za-z_][\w:.-]*)/g;
const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const XLINK_NAMESPACE = "http://www.w3.org/1999/xlink";

/** Whether a value is free of anything that runs or fetches. */
function safeValue(value: string): boolean {
	const stripped = value.replace(NAMED_ENTITY, "");
	if (stripped.includes("&")) return false;
	const text = value.toLowerCase().replace(/[\s\p{Cc}]+/gu, "");
	if (/javascript:|data:|vbscript:|@import|expression\(|<|>/.test(text)) {
		return false;
	}
	// `url(…)` may only point inside the document.
	for (const match of text.matchAll(/url\(([^)]*)\)/g)) {
		if (!/^["']?#/.test(match[1]!)) return false;
	}
	return true;
}

function attributesOf(element: string, source: string): string {
	const kept: string[] = [];
	for (const match of source.matchAll(ATTRIBUTE)) {
		const name = match[1] ?? match[4]!;
		const value = match[2] ?? match[3];
		if (value === undefined) continue;
		const lower = name.toLowerCase();
		if (lower.startsWith("on")) continue;
		if (lower === "xmlns") {
			if (value === SVG_NAMESPACE) kept.push(`xmlns="${SVG_NAMESPACE}"`);
			continue;
		}
		if (lower === "xmlns:xlink") {
			if (value === XLINK_NAMESPACE)
				kept.push(`xmlns:xlink="${XLINK_NAMESPACE}"`);
			continue;
		}
		if (lower.startsWith("xmlns")) continue;
		if (lower === "href" || lower === "xlink:href") {
			if (
				!/^#[\w.:-]+$/.test(value) ||
				!["use", "linearGradient", "radialGradient", "pattern"].includes(
					element,
				)
			) {
				continue;
			}
		} else if (!/^[a-z][a-z0-9-]*(?::[a-z][a-z0-9-]*)?$/i.test(name)) {
			continue;
		}
		if (!safeValue(value)) continue;
		kept.push(`${name}="${value.replace(/"/g, "&quot;")}"`);
	}
	return kept.length === 0 ? "" : ` ${kept.join(" ")}`;
}

/** The sanitised SVG text; throws `SvgRejectedError` when the file cannot be made safe. */
export function sanitizeSvg(source: string): string {
	if (/<!DOCTYPE|<!ENTITY/i.test(source)) {
		throw new SvgRejectedError("The SVG declares a DOCTYPE or entities");
	}
	const out: string[] = [];
	const stack: string[] = [];
	let skipDepth = 0;
	let rootSeen = false;
	let position = 0;
	while (position < source.length) {
		if (source[position] !== "<") {
			const end = source.indexOf("<", position);
			const text = source.slice(position, end === -1 ? undefined : end);
			position = end === -1 ? source.length : end;
			const parent = stack.at(-1);
			if (skipDepth === 0 && parent !== undefined && TEXT_PARENTS.has(parent)) {
				if (text.replace(NAMED_ENTITY, "").includes("&")) {
					throw new SvgRejectedError("The SVG text uses an unknown entity");
				}
				out.push(text.replace(/>/g, "&gt;"));
			}
			continue;
		}
		const rest = source.slice(position);
		const comment =
			/^<!--[\s\S]*?-->|^<\?[\s\S]*?\?>|^<!\[CDATA\[[\s\S]*?\]\]>/.exec(rest);
		if (comment) {
			position += comment[0].length;
			continue;
		}
		TAG.lastIndex = position;
		const tag = TAG.exec(source);
		if (tag === null)
			throw new SvgRejectedError("The SVG has markup that cannot be read");
		position += tag[0].length;
		const closing = tag[0].startsWith("</");
		const selfClosing = tag[0].endsWith("/>");
		const nameMatch = /^<\/?([A-Za-z][\w:.-]*)/.exec(tag[0])!;
		const element = CANONICAL.get(nameMatch[1]!.toLowerCase());
		const rawName = nameMatch[1]!;
		if (closing) {
			if (stack.pop() !== (element ?? rawName.toLowerCase())) {
				throw new SvgRejectedError("The SVG has mismatched tags");
			}
			if (skipDepth > 0) skipDepth -= 1;
			else out.push(`</${element}>`);
			continue;
		}
		const tracked = element ?? rawName.toLowerCase();
		if (!selfClosing) stack.push(tracked);
		if (skipDepth > 0 || element === undefined) {
			if (!selfClosing) skipDepth += 1;
			continue;
		}
		if (!rootSeen) {
			if (element !== "svg")
				throw new SvgRejectedError("The root element is not svg");
			rootSeen = true;
		}
		const attributes = attributesOf(
			element,
			tag[0].slice(nameMatch[0].length).replace(/\/?>$/, ""),
		);
		out.push(`<${element}${attributes}${selfClosing ? "/>" : ">"}`);
	}
	if (!rootSeen || stack.length > 0) {
		throw new SvgRejectedError("The SVG is incomplete");
	}
	return out.join("");
}
