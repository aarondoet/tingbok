import { defineServer } from "@tingbok/plugin-sdk";
import type { Temporal } from "@tingbok/plugin-sdk/time";
import * as v from "valibot";
import { NOTE_LANG, type NoteViewData } from "./block.js";
import { m } from "./i18n.gen.js";
import manifest from "./manifest.js";

const saveInput = v.object({ note: v.pipe(v.string(), v.minLength(1)) });
const saveOutput = v.object({ note: v.string() });

/** Minutes from another system; `key` is its name for the meeting. */
type Minutes = {
	key: string;
	typeId: string;
	date: Temporal.PlainDate;
	markdown: string;
};

export default defineServer({
	manifest,
	actions: { save: { input: saveInput, output: saveOutput } },
	setup: ({ actions, asSystem, db, hooks, protocols, views }) => {
		const saved = hooks.defineHook("saved", saveInput);
		hooks.before("auth.login", () => {});
		hooks.before("plugin.disable", () => {});
		hooks.collect("export.pdf.section", ({ locale }) => [
			{
				id: "example:surface/marker",
				title: m.title({}, { locale }),
				html: `<p>${m.marker({}, { locale })}</p>`,
			},
		]);
		actions.define("save", {
			input: saveInput,
			output: saveOutput,
			permission: "example:surface.use",
			handler: async ({ note }) => {
				await db.transaction((tx) => hooks.run(saved, { note }, { tx }));
				return { note };
			},
		});
		const titleOf = async (protocolId: string) =>
			(await protocols.get(protocolId))?.title;
		views.define<NoteViewData>(NOTE_LANG, {
			load: async ({ protocolId, blocks }) => {
				const title = await titleOf(protocolId);
				return blocks.map(() => (title === undefined ? {} : { title }));
			},
		});
		return {
			/** The title of a protocol, for whoever the calling code acts for. */
			titleOf,
			/** The title of any protocol: this export answers for what its callers do with it. */
			titleOfAny: (protocolId: string) => asSystem(() => titleOf(protocolId)),
			/** Adds an agenda item for whoever the calling code acts for: their rights decide. */
			addItem: (protocolId: string, title: string) =>
				protocols.edit({
					protocolId,
					change: (draft) => draft.addItem({ title }),
				}),
			/** Takes over the minutes of a meeting held elsewhere and publishes them, as the plugin itself. */
			record: ({ key, ...minutes }: Minutes) =>
				asSystem(async () => {
					const { protocolId, created } = await protocols.create({
						...minutes,
						originKey: `example:surface/${key}`,
					});
					if (created) {
						await protocols.changeStatus({ protocolId, to: "in-progress" });
						await protocols.changeStatus({ protocolId, to: "draft" });
						await protocols.publish({ protocolId });
					}
					return protocolId;
				}),
			/** Takes recorded minutes off the public page. */
			withdraw: (protocolId: string) =>
				asSystem(() => protocols.unpublish(protocolId)),
		};
	},
});
