import { definePlugin, outboundAllowList } from "@tingbok/plugin-sdk";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import {
	DEFAULT_MAX_COPIES,
	OPTION_KEYS,
	printerDefaultsSchema,
	printOptionsStored,
} from "./options.ts";

/** A group name in a printer's allowed groups (an SSO group, as the identity provider names it). */
const groupName = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1),
	v.maxLength(200),
);

/**
 * One printer an administrator configures, checked when it is saved: an admin-chosen address and the defaults
 * of its jobs.
 */
export const printerSetting = v.pipe(
	v.object({
		id: v.pipe(v.string(), v.regex(/^[a-z0-9][a-z0-9-]{0,39}$/)),
		name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(100)),
		/** What connects the printer, `<pluginId>/<id>` of a plugin's transport; without it the printer uses IPP. */
		transport: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(200))),
		/** An IPP URI, or what the transport asks for. */
		uri: v.pipe(v.string(), v.trim(), v.maxLength(2000)),
		defaults: printerDefaultsSchema,
		userOverridable: v.array(v.picklist(OPTION_KEYS)),
		/** The groups allowed to print here; none means every user who may print. Admins always may. */
		allowedGroups: v.optional(v.array(groupName)),
	}),
	v.check(
		({ transport, uri }) =>
			transport !== undefined || /^ipps?:\/\/[^\s]+$/.test(uri),
		"An IPP printer needs an ipp:// or ipps:// address",
	),
);

/**
 * A printer as the settings store it: the same fields as plain text (the settings form accepts no
 * patterns; `savePrinters` checks them before it stores anything).
 */
export const storedPrinter = v.object({
	id: v.string(),
	name: v.pipe(v.string(), v.maxLength(100)),
	transport: v.optional(v.string()),
	uri: v.string(),
	defaults: printOptionsStored,
	userOverridable: v.array(v.string()),
	allowedGroups: v.optional(v.array(v.string())),
});

export type PrinterSetting = v.InferOutput<typeof printerSetting>;

/** A printer as the settings hold it (validated when it was saved). */
export type StoredPrinter = v.InferOutput<typeof storedPrinter>;

/** The global settings: the printers, the default printer and the copies limit. */
export const globalSettings = v.object({
	printers: v.optional(v.array(storedPrinter), []),
	defaultPrinterId: v.optional(v.string()),
	maxCopies: v.optional(
		v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100)),
		DEFAULT_MAX_COPIES,
	),
});

/** The settings of a user: the preferred printer and the copies. */
export const userSettings = v.object({
	preferredPrinterId: v.optional(v.string()),
	copies: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
});

export default definePlugin({
	id: "builtin:printer",
	version: "0.4.0",
	apiVersion: "^0.0.0",
	title: m.title,
	description: m.description,
	hookPoints: [
		{ name: "job.before-queue", modes: ["before"] },
		{ name: "job.queued", modes: ["after"] },
	],
	// Printing checks the protocol read permissions through the PDF export, for the version asked for; these
	// two permissions cover the printer itself.
	permissions: [
		{
			id: "builtin:printer.print",
			scope: "global",
			rule: { authenticated: true },
			label: m.permission_print,
		},
		{
			id: "builtin:printer.manage",
			scope: "global",
			rule: { admin: true },
			label: m.permission_manage,
		},
	],
	settings: {
		global: globalSettings,
		user: userSettings,
	},
	docs: { dir: "docs" },
	// The printers' outgoing allow-list (ADR 0067): a printer on a private address is refused until the operator names it.
	env: { PRINTER_ALLOW_PRIVATE: outboundAllowList },
});
