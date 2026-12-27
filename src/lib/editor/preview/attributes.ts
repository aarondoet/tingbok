/*
 * The attributes of a sanitised hast element as Svelte attributes: hast names the properties as JavaScript
 * names (`className`, `colSpan`), the HTML attributes are lower case. The sanitiser has already removed
 * every attribute that is not allowed, so the values pass through as they are.
 *
 * Pure.
 */
import type { Element as HastElement } from "hast";

/** The hast property names whose HTML attribute is spelled differently. */
const NAMES: Readonly<Record<string, string>> = {
	className: "class",
	colSpan: "colspan",
	rowSpan: "rowspan",
	htmlFor: "for",
};

/** The class of a task's status (`display.ts`); its icon, if it has one, is named in `data-icon`. */
export const STATUS_CLASS = "task-status";

/** The HTML attributes of an element: names mapped, class lists joined, empty values dropped. */
export function attributesOf(
	element: HastElement,
): Record<string, string | number | boolean> {
	const attributes: Record<string, string | number | boolean> = {};
	for (const [name, value] of Object.entries(element.properties)) {
		if (value === undefined || value === null || value === false) continue;
		const attribute = NAMES[name] ?? name.toLowerCase();
		attributes[attribute] = Array.isArray(value)
			? value.join(" ")
			: (value as string | number | boolean);
	}
	return attributes;
}
