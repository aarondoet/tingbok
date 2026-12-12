/*
 * The entries of the problems panel and the gutter tooltips: each diagnostic is a `DiagnosticEntry`
 * component (message first, the ignore actions, "Go to text"), mounted into an element. After an
 * action, the focus returns to the diagnostic, or to the next one when it is gone, or to the panel's
 * heading. An entry reads the diagnostic through a reference, so a re-lint updates what its actions
 * act on without remounting it (a reason being typed survives a collaborator's edit).
 */
import { forceLinting } from "@codemirror/lint";
import { EditorSelection } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { mount, unmount } from "svelte";
import DiagnosticEntry from "../diagnostics/DiagnosticEntry.svelte";
import {
	type ActionHost,
	outcomeMessage,
	runAction,
} from "../diagnostics/actions.ts";
import type { IgnoreAction } from "../diagnostics/ignore.ts";
import type { DiagnosticItem } from "../diagnostics/items.ts";
import {
	fixOutcomeMessage,
	type QuickFixes,
} from "../diagnostics/quickfixes.ts";

/** What the entries need from the editor. */
export interface EntryOptions {
	readonly view: () => EditorView;
	readonly host: ActionHost;
	/** Whether the user may change the text now (permission and an editable protocol). */
	readonly canEdit: () => boolean;
	readonly announce: (message: string) => void;
	/** The quick fixes of the protocol; entries show no fixes without them. */
	readonly quickFixes?: QuickFixes;
}

/** The latest item of an entry; a re-lint replaces `current`. */
export interface ItemRef {
	current: DiagnosticItem;
}

/** Where the focus was when an action ran: the entry's key and its index in the panel's list. */
interface Pending {
	readonly key: string;
	readonly index: number;
}

/** The key that identifies a diagnostic across a re-lint: its rule and the text it is anchored on. */
export function entryKey(item: DiagnosticItem, text: string): string {
	const { start, end } = item.diagnostic.anchor.offsets;
	return `${item.diagnostic.ruleId}|${text.slice(start, end)}`;
}

/** What makes a mounted entry stale: its content, not its position. */
export function entrySignature(item: DiagnosticItem, canEdit: boolean): string {
	return JSON.stringify([
		item.diagnostic.ruleId,
		item.diagnostic.level,
		item.diagnostic.suppression ?? null,
		item.message,
		item.availability,
		item.fixes,
		canEdit,
	]);
}

/** The renderer of the entries of one editor. */
export interface EntryRenderer {
	/** The element for a diagnostic. */
	render(ref: ItemRef): HTMLElement;
	/** Unmounts the entries that are no longer on the page. */
	prune(): void;
	/** Moves the focus to where an action left off, once the panel shows the new list. */
	restoreFocus(): void;
	destroy(): void;
}

export function createEntryRenderer(options: EntryOptions): EntryRenderer {
	const mounted = new Map<HTMLElement, Record<string, unknown>>();
	let pending: Pending | undefined;

	const goTo = (offset: number) => {
		const view = options.view();
		const at = Math.min(offset, view.state.doc.length);
		view.dispatch({
			selection: EditorSelection.cursor(at),
			scrollIntoView: true,
		});
		view.focus();
	};

	/** Runs an action or a fix; once applied, the focus follows to the next entry. */
	const act = (
		ref: ItemRef,
		root: HTMLElement,
		run: () => { status: string; said: string },
	) => {
		const view = options.view();
		const text = view.state.doc.toString();
		const item = ref.current;
		const { status, said } = run();
		options.announce(said);
		if (status === "applied") {
			const list = [
				...view.dom.querySelectorAll<HTMLElement>(".diagnostic-entry-host"),
			];
			pending = {
				key: entryKey(item, text),
				index: Math.max(0, list.indexOf(root)),
			};
			// Show the result now, not after the linter's delay.
			forceLinting(view);
		}
	};

	return {
		render(ref) {
			const root = document.createElement("div");
			root.className = "diagnostic-entry-host";
			const view = options.view();
			root.dataset.key = entryKey(ref.current, view.state.doc.toString());
			const instance = mount(DiagnosticEntry, {
				target: root,
				props: {
					diagnostic: ref.current.diagnostic,
					message: ref.current.message,
					availability: ref.current.availability,
					canEdit: options.canEdit(),
					fixes: ref.current.fixes,
					onFix: (id: string) =>
						act(ref, root, () => {
							const { diagnostic, fixes } = ref.current;
							const status = (options.quickFixes as QuickFixes).apply(
								options.host,
								diagnostic,
								id,
							);
							const label = (
								fixes.find((fix) => fix.id === id) as { label: string }
							).label;
							return { status, said: fixOutcomeMessage(status, label) };
						}),
					onAction: (action: IgnoreAction, reason: string | undefined) =>
						act(ref, root, () => {
							const { diagnostic, message } = ref.current;
							const status = runAction(
								options.host,
								diagnostic,
								action,
								reason,
							);
							return {
								status,
								said: outcomeMessage(action, status, message),
							};
						}),
					onGoTo: () => goTo(ref.current.diagnostic.anchor.offsets.start),
				},
			});
			mounted.set(root, instance);
			return root;
		},
		prune() {
			for (const [root, instance] of mounted) {
				if (!root.isConnected) {
					void unmount(instance);
					mounted.delete(root);
				}
			}
		},
		restoreFocus() {
			const wanted = pending;
			if (wanted === undefined) {
				return;
			}
			pending = undefined;
			const view = options.view();
			const list = [
				...view.dom.querySelectorAll<HTMLElement>(".diagnostic-entry-host"),
			];
			const target =
				list.find((root) => root.dataset.key === wanted.key) ??
				list[Math.min(wanted.index, list.length - 1)];
			const focusable =
				target?.querySelector<HTMLElement>(".diagnostic-entry") ??
				view.dom.querySelector<HTMLElement>(".source-problems-heading");
			focusable?.focus();
		},
		destroy() {
			for (const instance of mounted.values()) {
				void unmount(instance);
			}
			mounted.clear();
		},
	};
}
