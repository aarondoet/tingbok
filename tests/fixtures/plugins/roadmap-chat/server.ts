import { ActionAbort, defineServer } from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import type {} from "@tingbok/plugin-sdk/builtin/todos";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import manifest from "./manifest.js";
import { isSigned } from "./signature.js";

export default defineServer({
	manifest,
	actions: {},
	setup: ({
		asSystem,
		config,
		hooks,
		http,
		jobs,
		plugins,
		protocols,
		routes,
		settings,
		types,
	}) => {
		/** The meeting type that belongs to a channel. */
		const typeOf = async (channel: string) => {
			const { channels } = await settings.global.get();
			const entry = channels.find((entry) => entry.channel === channel);
			return (await types.readable()).find(
				({ shortName }) => shortName === entry?.type,
			)?.id;
		};
		/** Writes a todo for the people of a channel, and says what became of it. */
		const addTodo = async (channel: string, text: string) => {
			const typeId = await typeOf(channel);
			if (typeId === undefined) return m.no_type();
			try {
				const { todoId } = await plugins
					.get("builtin:todos")!
					.create({ typeId, text });
				return m.added({ id: todoId });
			} catch (error) {
				// Such as: the meeting type has no protocol that can be edited.
				if (error instanceof ActionAbort) return error.reason();
				throw error;
			}
		};
		routes.add({
			method: "POST",
			path: "/commands",
			auth: "public",
			body: "raw",
			maxBytes: 20_000,
			output: v.object({ response_type: v.string(), text: v.string() }),
			handler: async (bytes, { headers }) => {
				const { signingSecret } = await settings.global.get();
				const now = Temporal.Now.instant().epochMilliseconds / 1000;
				if (
					signingSecret === undefined ||
					!isSigned({ bytes, headers }, signingSecret, now)
				) {
					return new Response(null, { status: 401 });
				}
				const command = new URLSearchParams(new TextDecoder().decode(bytes));
				const text = await asSystem(() =>
					addTodo(command.get("channel_name") ?? "", command.get("text") ?? ""),
				);
				return { response_type: "ephemeral", text };
			},
		});
		hooks.after("protocol.publish", ({ protocolId }) =>
			jobs.enqueue("announce", { protocolId }, { key: protocolId }),
		);
		jobs.define<{ protocolId: string }>("announce", async ({ protocolId }) => {
			const { webhookUrl, language } = await settings.global.get();
			const protocol = await protocols.get(protocolId);
			if (webhookUrl === undefined || protocol?.status !== "published") return;
			// Only the link: what a protocol says stays in the app.
			const link = `${config.baseUrl}/protocols/${protocol.slug}`;
			const response = await http.fetch(webhookUrl, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					text: m.published({ link }, { locale: language }),
				}),
			});
			// A failed job runs again.
			if (!response.ok) throw new Error(`The chat answered ${response.status}`);
		});
	},
});
