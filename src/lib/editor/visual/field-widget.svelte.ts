/*
 * The controls of plugins in the forms of the visual editor. A node view is plain DOM, so a control is mounted
 * into it and gets the editor's component contexts handed over.
 */
import { mount, unmount } from "svelte";
import type { FieldWidgetProps } from "@tingbok/plugin-sdk";
import type { FieldWidgetEntry } from "#lib/plugin-runtime/client/runtime.ts";
import type { ReportFailure } from "../extensions.ts";
import FieldWidget from "./FieldWidget.svelte";

/** A mounted control: `show` gives it the value the text has now. */
export interface MountedWidget {
	show(value: unknown): void;
	destroy(): void;
}

/** Mounts the control of one field; `onfail` is told once it does not work. */
export type MountWidget = (
	target: HTMLElement,
	field: Pick<FieldWidgetProps, "id" | "value" | "required" | "onchange">,
	onfail: () => void,
) => MountedWidget;

/** What the editor hands to every control. */
type EditorProps = Omit<
	FieldWidgetProps,
	"id" | "value" | "required" | "onchange"
>;

export function widgetMounter(
	entry: FieldWidgetEntry,
	editor: EditorProps,
	context: Map<unknown, unknown>,
	report: ReportFailure,
): MountWidget {
	return (target, field, onfail) => {
		const props = $state<FieldWidgetProps>({ ...editor, ...field });
		const instance = mount(FieldWidget, {
			target,
			context,
			props: {
				plugin: entry.plugin,
				component: entry.component,
				props,
				onfail: (error: unknown) => {
					report(entry.plugin, error);
					onfail();
				},
			},
		});
		return {
			show(value) {
				props.value = value;
			},
			destroy() {
				void unmount(instance);
			},
		};
	};
}
