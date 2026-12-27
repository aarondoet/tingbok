import { defineClient } from "@tingbok/plugin-sdk";
import AllTodosPage from "./AllTodosPage.svelte";
import { TODO_LANG } from "./block.ts";
import { m } from "./i18n.gen.js";
import MyTodosPage from "./MyTodosPage.svelte";
import ProtocolTodos from "./ProtocolTodos.svelte";
import ReminderField from "./ReminderField.svelte";
import SharedTodo from "./SharedTodo.svelte";
import SharedTodos from "./SharedTodos.svelte";
import TodoAdminSettings from "./TodoAdminSettings.svelte";
import TodoPage from "./TodoPage.svelte";
import TodosBlock from "./TodosBlock.svelte";
import TodosView from "./TodosView.svelte";
import TodoSettings from "./TodoSettings.svelte";
import TodosWidget from "./TodosWidget.svelte";
import TypeSettings from "./TypeSettings.svelte";

// The pages are served under /x/builtin/todos/…; `all` is a page of its own, any other segment a todo's number.
export default defineClient(({ ui }) => {
	ui.route("/", MyTodosPage, { title: m.page_mine_title });
	ui.route("/all", AllTodosPage, { title: m.page_all_title });
	ui.route("/:id", TodoPage, { title: m.page_todo_title });
	ui.navItem({ label: m.nav_todos, href: "/x/builtin/todos", order: 30 });
	ui.slot("protocol.sidebar", ProtocolTodos, { order: 30 });
	ui.slot("type.form.section", TypeSettings, { order: 45 });
	ui.dashboardWidget(TodosWidget);
	ui.render("todos", TodosBlock, { view: TodosView });
	ui.editor.fieldWidget(TODO_LANG, "remind", ReminderField);
	ui.settingsPanel("user", TodoSettings);
	ui.settingsPanel("admin", TodoAdminSettings);
	return { TodoRow: SharedTodo, TodoList: SharedTodos };
});
