import { defineClient } from "@tingbok/plugin-sdk";
import { m } from "./i18n.gen.js";
import { NOTE_LANG } from "./block.ts";
import DueField from "./DueField.svelte";
import Header from "./Header.svelte";
import Marker from "./Marker.svelte";
import NoteBlock from "./NoteBlock.svelte";
import Notes from "./Notes.svelte";
import NoteView from "./NoteView.svelte";
import Row from "./Row.svelte";
import TodoList from "./TodoList.svelte";
import TodoNote from "./TodoNote.svelte";
import TodoRow from "./TodoRow.svelte";
import Tool from "./Tool.svelte";
import UserEntry from "./UserEntry.svelte";
import Widget from "./Widget.svelte";
import type {} from "./types.ts";
import type {} from "../../../../src/plugins/builtin/todos/types.ts";

export default defineClient(({ ui }) => {
	ui.navItem({ label: m.title, href: "/", icon: "star" });
	ui.route("/", Notes, { title: m.title });
	ui.slot("nav.main", Marker);
	ui.slot("nav.user", UserEntry);
	ui.slot("docs.sidebar", Marker);
	ui.slot("public.header", Marker);
	ui.slot("protocol.header", Marker);
	ui.slot("protocol.sidebar", Marker);
	ui.slot("protocol.toolbar", Marker);
	ui.slot("protocol.footer", Marker);
	ui.slot("protocol.view.footer", Marker);
	ui.slot("agenda.item.actions", Marker);
	ui.slot("editor.toolbar.insert", Tool);
	ui.slot("editor.toolbar.extra", Tool);
	ui.slot("type.form.section", Marker);
	ui.slot("block.actions:todos", Marker);
	ui.override("ProtocolHeader", Header);
	ui.override("ProtocolRow", Row);
	ui.slot("builtin:todos/todo.actions", TodoNote);
	ui.slot("builtin:todos/todo.page", TodoNote);
	ui.override("builtin:todos/TodoRow", TodoRow);
	ui.override("builtin:todos/TodoList", TodoList);
	ui.editor.extension({
		visual: () => import("./visual.ts"),
		source: () => import("./source.ts"),
	});
	ui.editor.fieldWidget("todo", "due", DueField);
	ui.render(NOTE_LANG, NoteBlock, { view: NoteView });
	ui.dashboardWidget(Marker);
	ui.settingsPanel("user", Marker);
	ui.settingsPanel("admin", Marker);
	ui.settingWidget("example-surface", Widget);
});
