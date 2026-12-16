/*
 * The public types of `builtin:todos`: the events other plugins observe
 * (`ctx.hooks.after("builtin:todos/todo.created", …)`), delivered at least once.
 */
import type { TodoStatus } from "./block.ts";

declare module "@tingbok/plugin-sdk" {
	interface PluginEvents {
		"builtin:todos/todo.created": { todoId: string };
		"builtin:todos/todo.deleted": { todoId: string };
		"builtin:todos/todo.status-changed": {
			todoId: string;
			from: TodoStatus;
			to: TodoStatus;
		};
		"builtin:todos/todo.assigned": {
			todoId: string;
			added: string[];
			removed: string[];
		};
		"builtin:todos/todo.changed": { todoIds: string[] };
	}
}
