import { definePlugin } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";

export default definePlugin({
	id: "builtin:people",
	version: "0.7.0",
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
	// The owner of the identity namespace `P`. People never appear as block nodes of a document; the
	// server part answers for the guest entries that attached plugins (builtin:attendance, `attendees[*]`)
	// bind to `P`, creating the guest in the people registry. The manifest's fallback owns nothing.
	syntax: {
		identity: { namespace: "P", assign: async () => undefined },
	},
	// The search index is optional: without it, the people are simply not indexed.
	dependencies: {
		optional: { "builtin:search": ">=0.1.0 <0.3.0" },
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
		{ name: "person.before-merge", modes: ["collect"] },
		{ name: "person.before-forget", modes: ["collect"] },
		{ name: "person.resolve-extra", modes: ["collect"] },
	],
	slots: [{ name: "person.card" }, { name: "people-group.card" }],
	docs: { dir: "docs" },
	// The export of a person's data reads what every dataset holds about them (ADR 0075).
	datasetAccess: "read",
});
