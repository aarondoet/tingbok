/*
 * The summary after a collapsed heading (SPEC §7.7), shared by the visual and the source editor: the
 * hidden parts counted, the block types with their insert labels, and the Internal chip.
 *
 * Built with the DOM, so it is only called in a browser.
 */
import { m } from "#lib/i18n/generated/messages.js";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import type { FoldSummary } from "./fold-model.ts";
import { entryLabel, insertEntries } from "./visual/inserts.ts";

/** The label of a block type in the summary, by its `lang`. */
export type LabelOf = (lang: string) => string;

/** A small element with a class and optional text. */
function el(tag: string, className: string, text?: string): HTMLElement {
	const element = document.createElement(tag);
	element.className = className;
	if (text !== undefined) {
		element.textContent = text;
	}
	return element;
}

/**
 * The texts of a summary, in order: the hidden subheadings and lines, then the block types, counted; or
 * the empty section's text. The preview renders the same texts.
 */
export function summaryTexts(summary: FoldSummary, labelOf: LabelOf): string[] {
	const parts: string[] = [];
	if (summary.subheadings > 0) {
		parts.push(m.fold_summary_subheadings({ count: summary.subheadings }));
	}
	if (summary.lines > 0) {
		parts.push(m.fold_summary_lines({ count: summary.lines }));
	}
	for (const { lang, count } of summary.types) {
		parts.push(m.fold_summary_type({ count, label: labelOf(lang) }));
	}
	if (parts.length === 0) {
		parts.push(m.fold_summary_empty());
	}
	return parts;
}

/** The summary after a collapsed heading: its hidden parts, counted, and the Internal chip. */
export function summaryElement(
	id: string,
	summary: FoldSummary,
	labelOf: LabelOf,
): HTMLElement {
	const wrap = el("div", "visual-fold-summary");
	wrap.id = id;
	wrap.contentEditable = "false";
	for (const part of summaryTexts(summary, labelOf)) {
		wrap.append(el("span", "visual-fold-part", part));
	}
	if (summary.internal) {
		wrap.append(
			el(
				"span",
				"visual-chip visual-chip-internal",
				m.visual_editor_internal_chip(),
			),
		);
	}
	return wrap;
}

/** The labels of the block types of a registry: each type's insert label, or its name when it has none. */
export function labelsOf(registry: SyntaxRegistry): LabelOf {
	return (lang) => {
		const entry = insertEntries(registry).find(
			(candidate) => candidate.lang === lang,
		);
		return entry === undefined ? lang : entryLabel(entry);
	};
}
