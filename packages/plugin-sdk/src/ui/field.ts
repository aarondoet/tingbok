/**
 * The wiring between a `Field` and the control inside it: the control takes the field's id (so the
 * label points at it), is described by the hint and the error, and is marked invalid and required.
 */
import { getContext, setContext } from "svelte";

export type FieldControl = {
	/** The control's id, which the field's label points at. */
	readonly id: string;
	/** The id of the field's label, for elements the label also names (a combobox's list). */
	readonly labelId: string | undefined;
	/** The ids of the hint and the error, for `aria-describedby`. */
	readonly describedBy: string | undefined;
	readonly invalid: boolean;
	readonly required: boolean;
};

const KEY = Symbol("tingbok.ui.field");

/** Called by `Field`; `undefined` stops a group's wiring from reaching the controls inside it. */
export function setFieldControl(control: FieldControl | undefined): void {
	setContext(KEY, control);
}

/** The surrounding field's wiring, if the control sits in a `Field`. */
export function getFieldControl(): FieldControl | undefined {
	return getContext<FieldControl | undefined>(KEY);
}

/** Joins `aria-describedby` id lists, leaving out empty ones. */
export function joinIds(
	...ids: (string | null | undefined)[]
): string | undefined {
	const joined = ids.filter(Boolean).join(" ");
	return joined === "" ? undefined : joined;
}
