/*
 * Core's permissions and implications: the v1 matrix. Adding one also adds its
 * rows to the matrix test in `policy.matrix.test.ts`.
 */
import { m } from "#lib/i18n/generated/messages.js";
import { permissionRegistrar } from "@tingbok/plugin-sdk/runtime";

const core = permissionRegistrar("core");
const { registerPermission } = core;

// Protocols and meeting types: by the actor's level on the type.
registerPermission({
	id: "core:protocol.read",
	scope: "type",
	rule: { level: "public" },
	label: m.permission_protocol_read,
	impliedBy: ["core:protocol.read-internal"],
	uses: [
		"src/lib/server/api/operations.ts",
		"src/lib/server/attachments/service.ts",
		"src/lib/server/export/protocol-zip.ts",
		"src/lib/server/meeting-types/readable.ts",
		"src/lib/server/pdf/export.ts",
		"src/lib/server/pdf/plugin-export.ts",
		"src/lib/server/protocol-access/access.ts",
		"src/lib/server/protocol-access/append.ts",
		"src/lib/server/protocols/badges.ts",
		"src/lib/server/protocols/list.ts",
		"src/lib/server/protocols/public.ts",
		"src/plugins/builtin/meetings/server.ts",
		"src/plugins/builtin/search/indexing.ts",
		"src/routes/(app)/+page.server.ts",
		"src/routes/(app)/protocols/+page.server.ts",
	],
});
registerPermission({
	id: "core:meeting-type.read",
	scope: "type",
	rule: { level: "public" },
	label: m.permission_meeting_type_read,
	uses: [
		"src/lib/server/api/operations.ts",
		"src/lib/server/protocol-access/access.ts",
		"src/routes/(app)/meeting-types/+page.server.ts",
		"src/routes/(app)/protocols/+page.server.ts",
		"src/routes/(app)/protocols/new/+page.server.ts",
	],
});
registerPermission({
	id: "core:protocol.read-internal",
	scope: "type",
	rule: { level: "internal" },
	label: m.permission_protocol_read_internal,
	impliedBy: ["core:protocol.edit"],
	uses: [
		"src/lib/server/api/operations.ts",
		"src/lib/server/attachments/service.ts",
		"src/lib/server/collab/access.ts",
		"src/lib/server/collab/attribution.ts",
		"src/lib/server/collab/server.ts",
		"src/lib/server/export/protocol-zip.ts",
		"src/lib/server/indexer/tags.ts",
		"src/lib/server/meeting-types/readable.ts",
		"src/lib/server/pdf/export.ts",
		"src/lib/server/protocol-access/access.ts",
		"src/lib/server/protocol-access/protocol-write.ts",
		"src/plugins/builtin/attendance/manifest.ts",
		"src/plugins/builtin/attendance/server.ts",
		"src/plugins/builtin/search/indexing.ts",
		"src/routes/(app)/protocols/[slug]/+page.server.ts",
		"src/routes/(app)/protocols/[slug]/attachments/[name]/+server.ts",
		"src/routes/(app)/protocols/[slug]/export.pdf/+server.ts",
		"src/routes/(app)/protocols/[slug]/export.zip/+server.ts",
	],
});
registerPermission({
	id: "core:history.read",
	scope: "type",
	rule: { level: "internal" },
	label: m.permission_history_read,
	uses: [
		"src/lib/server/api/operations.ts",
		"src/lib/server/protocol-access/history.ts",
		"src/routes/(app)/protocols/[slug]/history/+page.server.ts",
	],
});
registerPermission({
	id: "core:protocol.create",
	scope: "type",
	rule: { level: "editorial" },
	label: m.permission_protocol_create,
	uses: [
		"src/lib/remote/protocols.remote.ts",
		"src/lib/server/protocols/planned.ts",
		"src/routes/(app)/protocols/+page.server.ts",
		"src/routes/(app)/protocols/new/+page.server.ts",
	],
});
registerPermission({
	id: "core:protocol.edit",
	scope: "type",
	rule: { level: "editorial" },
	label: m.permission_protocol_edit,
	uses: [
		"src/lib/remote/history.remote.ts",
		"src/lib/remote/protocols.remote.ts",
		"src/lib/server/api/operations.ts",
		"src/lib/server/collab/access.ts",
		"src/lib/server/protocol-access/access.ts",
		"src/lib/server/protocol-access/append.ts",
		"src/lib/server/protocol-access/protocol-write.ts",
		"src/lib/server/protocols/plugin-lifecycle.ts",
		"src/plugins/builtin/attendance/server.ts",
		"src/plugins/builtin/meetings/server.ts",
		"src/plugins/builtin/motions/server.ts",
		"src/plugins/builtin/todos/server.ts",
		"src/routes/(app)/protocols/[slug]/+page.server.ts",
		"src/routes/(app)/protocols/[slug]/history/+page.server.ts",
	],
});
registerPermission({
	id: "core:protocol.publish",
	scope: "type",
	rule: { level: "editorial" },
	label: m.permission_protocol_publish,
	uses: [
		"src/lib/remote/protocols.remote.ts",
		"src/lib/server/api/operations.ts",
		"src/lib/server/protocols/plugin-lifecycle.ts",
		"src/routes/(app)/protocols/[slug]/+page.server.ts",
	],
});
registerPermission({
	id: "core:protocol.indexing",
	scope: "type",
	rule: { level: "editorial" },
	label: m.permission_protocol_indexing,
	uses: [
		"src/lib/remote/seo.remote.ts",
		"src/routes/(app)/protocols/[slug]/+page.server.ts",
	],
});
registerPermission({
	id: "core:history.restore",
	scope: "type",
	rule: { level: "editorial" },
	label: m.permission_history_restore,
});
registerPermission({
	id: "core:attachment.upload",
	scope: "type",
	rule: { level: "editorial" },
	label: m.permission_attachment_upload,
	uses: [
		"src/lib/remote/attachments.remote.ts",
		"src/lib/server/attachments/plugin-attachments.ts",
		"src/routes/(app)/protocols/[slug]/+page.server.ts",
		"src/routes/(app)/protocols/[slug]/attachments/+server.ts",
	],
});
registerPermission({
	id: "core:attachment.manage",
	scope: "global",
	rule: { admin: true },
	label: m.permission_attachment_manage,
	uses: [
		"src/lib/admin-sections.ts",
		"src/lib/remote/attachments.remote.ts",
		"src/routes/(app)/admin/attachments/+page.server.ts",
	],
});
registerPermission({
	id: "core:protocol.unpublish",
	scope: "type",
	rule: { level: "manage" },
	label: m.permission_protocol_unpublish,
	uses: [
		"src/lib/remote/protocols.remote.ts",
		"src/lib/server/protocols/plugin-lifecycle.ts",
		"src/routes/(app)/protocols/[slug]/+page.server.ts",
	],
});
registerPermission({
	id: "core:protocol.delete",
	scope: "type",
	rule: { level: "manage" },
	label: m.permission_protocol_delete,
	uses: [
		"src/lib/remote/protocols.remote.ts",
		"src/lib/server/protocols/planned.ts",
		"src/routes/(app)/protocols/[slug]/+page.server.ts",
		"src/routes/(app)/protocols/[slug]/delete/+page.server.ts",
	],
});
registerPermission({
	id: "core:protocol.agenda.override",
	scope: "type",
	rule: { level: "manage" },
	label: m.permission_protocol_agenda_override,
	uses: [
		"src/lib/protocols/ProtocolEditors.svelte",
		"src/lib/server/audit/core.ts",
		"src/lib/server/collab/access.ts",
		"src/lib/server/collab/store.ts",
		"src/lib/server/protocol-access/history.ts",
		"src/lib/server/protocol-access/protocol-write.ts",
		"src/routes/(app)/protocols/[slug]/+page.server.ts",
	],
});
registerPermission({
	id: "core:meeting-type.manage",
	scope: "type",
	rule: { level: "manage" },
	label: m.permission_meeting_type_manage,
	impliedBy: ["core:meeting-type.admin"],
	uses: [
		"src/lib/remote/meeting-types.remote.ts",
		"src/plugins/builtin/attendance/server.ts",
		"src/plugins/builtin/calendar/server.ts",
		"src/plugins/builtin/mail/server.ts",
		"src/plugins/builtin/meetings/server.ts",
		"src/plugins/builtin/motions/server.ts",
		"src/plugins/builtin/search/server.ts",
		"src/plugins/builtin/todos/server.ts",
		"src/routes/(app)/meeting-types/+page.server.ts",
		"src/routes/(app)/meeting-types/[id]/+page.server.ts",
	],
});

// Instance administration: admins only.
registerPermission({
	id: "core:meeting-type.admin",
	scope: "global",
	rule: { admin: true },
	label: m.permission_meeting_type_admin,
	uses: [
		"src/lib/remote/meeting-types.remote.ts",
		"src/routes/(app)/meeting-types/+page.server.ts",
		"src/routes/(app)/meeting-types/[id]/+page.server.ts",
		"src/routes/(app)/meeting-types/new/+page.server.ts",
	],
});
registerPermission({
	id: "core:audit.read",
	scope: "global",
	rule: { admin: true },
	label: m.permission_audit_read,
	uses: [
		"src/lib/admin-sections.ts",
		"src/lib/server/api/operations.ts",
		"src/lib/remote/audit.remote.ts",
		"src/routes/(app)/admin/audit/+page.server.ts",
		"src/routes/(app)/admin/audit/export/+server.ts",
	],
});
registerPermission({
	id: "core:permission.read",
	scope: "global",
	rule: { admin: true },
	label: m.permission_permission_read,
	uses: [
		"src/lib/admin-sections.ts",
		"src/routes/(app)/admin/permissions/+page.server.ts",
	],
});
registerPermission({
	id: "core:plugin.manage",
	scope: "global",
	rule: { admin: true },
	label: m.permission_plugin_manage,
	uses: [
		"src/lib/admin-sections.ts",
		"src/lib/remote/plugins.remote.ts",
		"src/plugins/builtin/motions/server.ts",
		"src/routes/(app)/admin/plugins/+page.server.ts",
	],
});
registerPermission({
	id: "core:webhook.manage",
	scope: "global",
	rule: { admin: true },
	label: m.permission_webhook_manage,
	uses: [
		"src/lib/admin-sections.ts",
		"src/lib/remote/webhooks.remote.ts",
		"src/lib/server/webhooks/endpoints.ts",
		"src/routes/(app)/admin/webhooks/+page.server.ts",
	],
});
registerPermission({
	id: "core:instance.export",
	scope: "global",
	rule: { admin: true },
	label: m.permission_instance_export,
	uses: [
		"src/lib/admin-sections.ts",
		"src/lib/remote/export.remote.ts",
		"src/routes/(app)/admin/export/+page.server.ts",
		"src/routes/(app)/admin/export/[id]/download/+server.ts",
	],
});
registerPermission({
	id: "core:template.manage",
	scope: "global",
	rule: { admin: true },
	label: m.permission_template_manage,
	uses: [
		"src/lib/admin-sections.ts",
		"src/lib/remote/templates.remote.ts",
		"src/routes/(app)/admin/templates/+page.server.ts",
		"src/routes/(app)/admin/templates/[id]/+page.server.ts",
		"src/routes/(app)/admin/templates/[id]/assets/+server.ts",
	],
});
registerPermission({
	id: "core:seo.manage",
	scope: "global",
	rule: { admin: true },
	label: m.permission_seo_manage,
	uses: [
		"src/lib/admin-sections.ts",
		"src/lib/remote/seo.remote.ts",
		"src/routes/(app)/admin/seo/+page.server.ts",
		"src/routes/(app)/admin/seo/upload/+server.ts",
	],
});
registerPermission({
	id: "core:token.manage",
	scope: "global",
	rule: { admin: true },
	label: m.permission_token_manage,
	uses: [
		"src/lib/admin-sections.ts",
		"src/lib/remote/api-keys.remote.ts",
		"src/lib/server/api-keys/keys.ts",
		"src/lib/server/api-keys/service.ts",
		"src/routes/(app)/admin/api-keys/+page.server.ts",
	],
});
registerPermission({
	id: "core:token.create",
	scope: "global",
	rule: { authenticated: true },
	label: m.permission_token_create,
	impliedBy: ["core:token.manage"],
	uses: ["src/lib/server/api-keys/keys.ts"],
});

// The signed-in user's own sessions (listing them, signing out elsewhere).
registerPermission({
	id: "core:session.manage",
	scope: "global",
	rule: { authenticated: true },
	label: m.permission_session_manage,
	uses: ["src/lib/remote/session.remote.ts"],
});

// Everyone, anonymous visitors included.
registerPermission({
	id: "core:locale.choose",
	scope: "global",
	rule: { anyone: true },
	label: m.permission_locale_choose,
	uses: ["src/lib/remote/locale.remote.ts"],
});

/** Core's permission declarations. */
export const corePermissions = core.set;
