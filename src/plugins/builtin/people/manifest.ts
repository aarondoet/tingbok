import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "builtin:people",
	version: "0.2.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	permissions: [
		{
			id: "builtin:people.manage",
			scope: "global",
			rule: { anyType: "manage" },
			label: m.permission_manage,
		},
		{
			id: "builtin:people.read",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_read,
		},
	],
	settings: {
		global: v.object({
			autoCreatePeople: v.pipe(
				v.optional(v.boolean(), true),
				v.title("plugin_builtin_people_setting_auto_create_people"),
			),
			showGuestsInSuggestions: v.pipe(
				v.optional(v.boolean(), true),
				v.title("plugin_builtin_people_setting_show_guests_in_suggestions"),
			),
		}),
	},
	// The owner of the identity namespace `P`. People never appear as block nodes of a document: the
	// guest entries of `attendees[*]` are attached by builtin:attendance, which creates the guests
	// through the people registry, so the owner's answer is always "not mine".
	syntax: {
		identity: { namespace: "P", assign: async () => undefined },
	},
	hookPoints: [
		{ name: "person.created", modes: ["after"] },
		{ name: "person.updated", modes: ["after"] },
		{ name: "person.archived", modes: ["after"] },
		{ name: "person.restored", modes: ["after"] },
		{ name: "person.merged", modes: ["after"] },
		{ name: "person.forgotten", modes: ["after"] },
		{ name: "people-group.created", modes: ["after"] },
		{ name: "people-group.changed", modes: ["after"] },
		{ name: "people-group.archived", modes: ["after"] },
		{ name: "membership.added", modes: ["after"] },
		{ name: "membership.removed", modes: ["after"] },
		{ name: "person.before-archive", modes: ["collect"] },
		{ name: "person.resolve-extra", modes: ["collect"] },
	],
});
