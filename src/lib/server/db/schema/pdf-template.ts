import { sql } from "drizzle-orm";
import {
	check,
	index,
	integer,
	pgTable,
	primaryKey,
	text,
	uuid,
} from "drizzle-orm/pg-core";
import { id } from "../columns.ts";
import { instantTz } from "../types.ts";
import { user } from "./auth.ts";
import { storedFile } from "./stored-file.ts";

/*
 * PDF templates (§10.5): named templates, each saved change a new version. The version number is
 * one counter for all templates (it starts at 2; the template that ships in the repository is
 * version 1), so `protocol_export.template_version` alone names the exact text an export used.
 * The assets of a version are files in storage, listed per version so that an old export can be
 * reproduced.
 */

// raw-sql: a check constraint on the name length, which Drizzle expresses as SQL.
/** A template an administrator manages; a meeting type selects one or uses the built-in default. */
export const pdfTemplate = pgTable(
	"pdf_template",
	{
		id: id(),
		/** Unique, 1 to 80 characters. */
		name: text("name").notNull().unique(),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
	},
	(table) => [
		check("pdf_template_name", sql`length(${table.name}) BETWEEN 1 AND 80`),
	],
);

// raw-sql: now() as the default of the creation instant, which Drizzle does not write as SQL.
/** One saved state of a template: the four texts. The latest version of a template is its current one. */
export const pdfTemplateVersion = pgTable(
	"pdf_template_version",
	{
		/** Global, starting at 2 (the built-in default is version 1). */
		version: integer("version")
			.primaryKey()
			.generatedAlwaysAsIdentity({ startWith: 2 }),
		templateId: uuid("template_id")
			.notNull()
			.references(() => pdfTemplate.id, { onDelete: "cascade" }),
		html: text("html").notNull(),
		css: text("css").notNull(),
		header: text("header").notNull(),
		footer: text("footer").notNull(),
		createdAt: instantTz("created_at")
			.notNull()
			.default(sql`now()`),
		createdBy: uuid("created_by").references(() => user.id, {
			onDelete: "set null",
		}),
	},
	(table) => [index("pdf_template_version_template_idx").on(table.templateId)],
);

// raw-sql: a check constraint on the asset name, which Drizzle expresses as SQL.
/** An asset (logo, font) of one template version, usable as `{{ assets.<name> }}` (a `data:` URL). */
export const pdfTemplateAsset = pgTable(
	"pdf_template_asset",
	{
		version: integer("version")
			.notNull()
			.references(() => pdfTemplateVersion.version, { onDelete: "cascade" }),
		name: text("name").notNull(),
		fileId: uuid("file_id")
			.notNull()
			.references(() => storedFile.id),
	},
	(table) => [
		primaryKey({ columns: [table.version, table.name] }),
		check(
			"pdf_template_asset_name",
			sql`${table.name} ~ '^[a-z][a-z0-9_]{0,39}$'`,
		),
	],
);
