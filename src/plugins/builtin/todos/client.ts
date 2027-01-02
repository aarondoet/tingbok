import { defineClient } from "@tingbok/plugin-sdk";
import { lazy } from "@tingbok/plugin-sdk/client";
import { TODO_LANG } from "./lang.ts";
import { m } from "./i18n.gen.js";

const AllTodosPage = lazy(() => import("./AllTodosPage.svelte"));
const MyTodosPage = lazy(() => import("./MyTodosPage.svelte"));
const ProtocolTodos = lazy(() => import("./ProtocolTodos.svelte"));
const ReminderField = lazy(() => import("./ReminderField.svelte"));
const SharedTodo = lazy(() => import("./SharedTodo.svelte"));
const SharedTodos = lazy(() => import("./SharedTodos.svelte"));
const TodoAdminSettings = lazy(() => import("./TodoAdminSettings.svelte"));
const TodoPage = lazy(() => import("./TodoPage.svelte"));
const TodosBlock = lazy(() => import("./TodosBlock.svelte"));
const TodosView = lazy(() => import("./TodosView.svelte"));
const TodoSettings = lazy(() => import("./TodoSettings.svelte"));
const TodosWidget = lazy(() => import("./TodosWidget.svelte"));
const TypeSettings = lazy(() => import("./TypeSettings.svelte"));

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
