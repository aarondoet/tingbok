/*
 * The roving tab stop of the visual editor's toolbar: Tab reaches the toolbar once, the arrow keys, Home and
 * End move between its tools. The tools of plugins are rendered by their own components, so the order is
 * read from the page and not from a list.
 */

/** The context key under which the toolbar shares its tab stop with the plugins' tools. */
export const ROVING = Symbol("tingbok.visual-editor.roving");

/** The tool that has the tab stop until another was focused. */
export const FIRST_TOOL = "undo";

export interface Roving {
	tabindex(id: string): 0 | -1;
	/** The tool has the focus, so the tab stop moves to it. */
	focused(id: string): void;
	/** The tool is gone: a tab stop on it goes back to the first tool. */
	removed(id: string): void;
	onkeydown(event: KeyboardEvent): void;
}

/** Moves the focus from the tool of the event to the one its key asks for. */
export function moveToolFocus(event: KeyboardEvent): void {
	const tool = event.currentTarget as HTMLElement;
	const toolbar = tool.closest('[role="toolbar"]') as HTMLElement;
	const tools = [...toolbar.querySelectorAll<HTMLElement>("[data-tool]")];
	const index = tools.indexOf(tool);
	const target = {
		ArrowRight: (index + 1) % tools.length,
		ArrowLeft: (index - 1 + tools.length) % tools.length,
		Home: 0,
		End: tools.length - 1,
	}[event.key];
	if (target === undefined) return;
	event.preventDefault();
	tools[target]!.focus();
}
