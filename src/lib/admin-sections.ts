/**
 * The administration sections, in the order of their sidebar, each with the permission that opens
 * it. The navigation lists a section to the users who hold its permission; the pages still check the
 * permission on the server. Pure data, so the server and the browser share it.
 */
import type { PermissionId } from "#lib/server/permissions/types.ts";

export const ADMIN_SECTIONS = [
	{ id: "plugins", permission: "core:plugin.manage" },
	{ id: "permissions", permission: "core:permission.read" },
	{ id: "audit", permission: "core:audit.read" },
	{ id: "seo", permission: "core:seo.manage" },
	{ id: "templates", permission: "core:template.manage" },
	{ id: "attachments", permission: "core:attachment.manage" },
	{ id: "api-keys", permission: "core:token.manage" },
	{ id: "webhooks", permission: "core:webhook.manage" },
	{ id: "export", permission: "core:instance.export" },
] as const satisfies readonly { id: string; permission: PermissionId }[];

export type AdminSectionId = (typeof ADMIN_SECTIONS)[number]["id"];

/** The ids of the sections whose permission `can` grants, in sidebar order. */
export function permittedAdminSections(
	can: (permission: PermissionId) => boolean,
): AdminSectionId[] {
	return ADMIN_SECTIONS.filter((section) => can(section.permission)).map(
		(section) => section.id,
	);
}
