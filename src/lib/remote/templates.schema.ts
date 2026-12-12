/*
 * The PDF template admin's forms. The client imports these schemas (for `form.preflight`), so they
 * hold only Valibot schemas and types: no server imports.
 */
import * as v from "valibot";
import { m } from "#lib/i18n/generated/messages.js";

const Id = v.pipe(v.string(), v.uuid());

/** The longest text of one template part. */
export const MAX_TEMPLATE_TEXT = 200_000;

const Name = v.pipe(
	v.string(),
	v.trim(),
	v.minLength(1, () => m.admin_templates_error_name()),
	v.maxLength(80, () => m.admin_templates_error_name()),
);

/** Creates a template (its first version is the default template). */
export const CreateTemplate = v.object({ name: Name });
export type CreateTemplate = v.InferOutput<typeof CreateTemplate>;

/** The four texts of a template. */
const texts = {
	html: v.pipe(v.string(), v.maxLength(MAX_TEMPLATE_TEXT)),
	css: v.pipe(v.string(), v.maxLength(MAX_TEMPLATE_TEXT)),
	header: v.pipe(v.string(), v.maxLength(MAX_TEMPLATE_TEXT)),
	footer: v.pipe(v.string(), v.maxLength(MAX_TEMPLATE_TEXT)),
};

/** Saves the name and the texts as a new version. */
export const SaveTemplate = v.object({ id: Id, name: Name, ...texts });
export type SaveTemplate = v.InferOutput<typeof SaveTemplate>;

/** The texts to preview, of the template with this id (its assets are used). */
export const PreviewTemplate = v.object({ id: Id, ...texts });
export type PreviewTemplate = v.InferOutput<typeof PreviewTemplate>;

/** A template by its id (reset, delete). */
export const TemplateRef = v.object({ id: Id });
export type TemplateRef = v.InferOutput<typeof TemplateRef>;

/** Removes an asset from a template (as a new version). */
export const RemoveTemplateAsset = v.object({
	id: Id,
	name: v.pipe(v.string(), v.regex(/^[a-z][a-z0-9_]{0,39}$/)),
});
export type RemoveTemplateAsset = v.InferOutput<typeof RemoveTemplateAsset>;
