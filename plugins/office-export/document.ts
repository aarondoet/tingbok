/*
 * What the page of an export loses on the way to an office document, and how it is kept. The PDF shows some things
 * through its styles alone: the frame around an internal part, the box around a status. Pandoc has no use for styles,
 * so this rewrites its document tree (https://pandoc.org/filters.html) between reading the page and writing the file.
 */

/** A node of pandoc's document tree: its type and its content. */
type Node = { t: string; c?: unknown };

const node = (t: string, c: unknown): Node => ({ t, c });

const isNode = (value: unknown): value is Node =>
	typeof value === "object" && value !== null && "t" in value;

/** Blocks with their text in bold, as a paragraph of its own. */
const boldBlocks = (blocks: Node[]): Node[] =>
	blocks.map((block) =>
		block.t === "Plain" ? node("Para", [node("Strong", block.c)]) : block,
	);

/** What stands for the elements with a class of the export's page. The content is that of a `div` or a `span`. */
const BY_CLASS: Readonly<Record<string, (content: Node[]) => Node>> = {
	// The page behind the text says that a protocol is not final. Here it is the first line.
	watermark: (blocks) => node("Div", [["", [], []], boldBlocks(blocks)]),
	"internal-part": (blocks) => node("BlockQuote", blocks),
	"internal-placeholder": (blocks) => node("BlockQuote", blocks),
	"task-status": (inlines) => node("Strong", inlines),
	"missing-image": (inlines) => node("Emph", inlines),
};

/** Rewrites a part of the tree, without the headings that `isTitle` names. */
function rewritten(value: unknown, isTitle: (node: Node) => boolean): unknown {
	if (Array.isArray(value)) {
		return value
			.filter((item) => !isNode(item) || !isTitle(item))
			.map((item) => rewritten(item, isTitle));
	}
	if (!isNode(value) || value.c === undefined) return value;
	const content = rewritten(value.c, isTitle);
	if (value.t === "Div" || value.t === "Span") {
		const [[, classes], children] = content as [[string, string[]], Node[]];
		const name = classes.find((name) => Object.hasOwn(BY_CLASS, name));
		if (name !== undefined) return BY_CLASS[name]!(children);
	}
	return node(value.t, content);
}

/**
 * Rewrites pandoc's JSON of an export's page. The title of the page becomes the title of the document, which pandoc
 * writes at its top, so a heading that only repeats it goes.
 */
export function shapeDocument(json: string): string {
	const document = JSON.parse(json) as {
		meta: { title?: Node };
		blocks: Node[];
	};
	const title = JSON.stringify(document.meta.title?.c);
	const isTitle = ({ t, c }: Node): boolean => {
		if (t !== "Header") return false;
		const [level, , text] = c as [number, unknown, Node[]];
		return level === 1 && JSON.stringify(text) === title;
	};
	return JSON.stringify({
		...document,
		blocks: rewritten(document.blocks, isTitle),
	});
}

/**
 * The page as pandoc reads all of it: of a page with a `main` element it reads that one only, and the watermark stands
 * before it. The text of a protocol cannot hold a tag, so these are the template's own.
 */
export const wholePage = (html: string): string =>
	html.replaceAll(/<(\/?)main(?=[\s>])/g, "<$1div");
