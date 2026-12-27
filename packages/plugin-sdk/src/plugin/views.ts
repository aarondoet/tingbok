/*
 * How a plugin shows its blocks where a protocol is read: on the read-only page and on the public page, which
 * work without JavaScript (ADR 0083). The client entry gives the component (`ui.render(lang, Editor, { view })`),
 * and `ctx.views` of the server entry its data.
 */

/** A block as its view gets it: its validated front matter and its body as text. */
export interface ViewBlock {
	attributes: Readonly<Record<string, unknown>>;
	body: string;
}

/** The blocks of one type in one protocol that are about to be shown. */
export interface ViewRequest {
	protocolId: string;
	/** The version that is shown. The public page always shows the public one. */
	version: "public" | "internal";
	/** The blocks in the order of the text. A block of the public version is without its internal parts. */
	blocks: readonly ViewBlock[];
}

export interface ViewDefinition<Data = unknown> {
	/**
	 * The data of the blocks: one entry for each of `request.blocks`, in their order. It runs once per page and
	 * block type, for whoever reads the page; on the public page for a visitor, signed in or not, because
	 * that page is the same for everybody. What it returns is sent to the browser. Under `ctx.asSystem` the plugin
	 * itself decides what the reader may see. When it fails or takes too long, the blocks are shown without it, in
	 * the app's plain form.
	 */
	load(request: ViewRequest): Promise<readonly Data[]>;
}

/** `ctx.views`: the data of this plugin's blocks where a protocol is read. */
export interface Views {
	/** Defines the data for a block type of this plugin (`syntax.blocks` in its manifest), once per type. */
	define<Data>(lang: string, definition: ViewDefinition<Data>): void;
}

/** What the view of a block type gets. */
export interface BlockViewProps<Data = unknown> extends ViewBlock {
	lang: string;
	protocolId: string;
	version: "public" | "internal";
	/** What the block's plugin loaded for this block; `undefined` when it defines no loader. */
	data: Data;
}
