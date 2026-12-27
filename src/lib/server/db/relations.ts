import { defineRelations } from "drizzle-orm";
import * as schema from "./schema/index.ts";

/** The core schema with its relations (RQBv2), for `db.query`. Relations are added per table. */
export const relations = defineRelations(schema, (r) => ({
	user: {
		sessions: r.many.session(),
		accounts: r.many.account(),
		groups: r.many.group({
			from: r.user.id.through(r.userGroup.userId),
			to: r.group.id.through(r.userGroup.groupId),
		}),
		groupSync: r.one.userGroupSync({
			from: r.user.id,
			to: r.userGroupSync.userId,
		}),
	},
	session: {
		user: r.one.user({
			from: r.session.userId,
			to: r.user.id,
			optional: false,
		}),
	},
	account: {
		user: r.one.user({
			from: r.account.userId,
			to: r.user.id,
			optional: false,
		}),
	},
	meetingType: {
		access: r.many.meetingTypeAccess(),
		protocols: r.many.protocol(),
		template: r.one.pdfTemplate({
			from: r.meetingType.templateId,
			to: r.pdfTemplate.id,
		}),
	},
	pdfTemplate: {
		versions: r.many.pdfTemplateVersion(),
	},
	apiKey: {
		creator: r.one.user({
			from: r.apiKey.createdById,
			to: r.user.id,
		}),
	},
	pdfTemplateVersion: {
		template: r.one.pdfTemplate({
			from: r.pdfTemplateVersion.templateId,
			to: r.pdfTemplate.id,
			optional: false,
		}),
		assets: r.many.pdfTemplateAsset(),
	},
	pdfTemplateAsset: {
		templateVersion: r.one.pdfTemplateVersion({
			from: r.pdfTemplateAsset.version,
			to: r.pdfTemplateVersion.version,
			optional: false,
		}),
		file: r.one.storedFile({
			from: r.pdfTemplateAsset.fileId,
			to: r.storedFile.id,
			optional: false,
		}),
	},
	protocol: {
		type: r.one.meetingType({
			from: r.protocol.typeId,
			to: r.meetingType.id,
			optional: false,
		}),
		agenda: r.many.agendaItem(),
		attachments: r.many.protocolAttachment(),
		exports: r.many.protocolExport(),
		ruleRuns: r.many.ruleRun(),
		ruleOccurrences: r.many.ruleOccurrence(),
	},
	agendaItem: {
		protocol: r.one.protocol({
			from: r.agendaItem.protocolId,
			to: r.protocol.id,
			optional: false,
		}),
	},
	protocolAttachment: {
		protocol: r.one.protocol({
			from: r.protocolAttachment.protocolId,
			to: r.protocol.id,
			optional: false,
		}),
		file: r.one.storedFile({
			from: r.protocolAttachment.fileId,
			to: r.storedFile.id,
			optional: false,
		}),
	},
	protocolExport: {
		protocol: r.one.protocol({
			from: r.protocolExport.protocolId,
			to: r.protocol.id,
			optional: false,
		}),
		file: r.one.storedFile({
			from: r.protocolExport.fileId,
			to: r.storedFile.id,
			optional: false,
		}),
	},
	storedFile: {
		attachments: r.many.protocolAttachment(),
		exports: r.many.protocolExport(),
		templateAssets: r.many.pdfTemplateAsset(),
		pluginFiles: r.many.pluginFile(),
		instanceExports: r.many.instanceExport(),
	},
	pluginFile: {
		file: r.one.storedFile({
			from: r.pluginFile.fileId,
			to: r.storedFile.id,
			optional: false,
		}),
	},
	ruleOccurrence: {
		protocol: r.one.protocol({
			from: r.ruleOccurrence.protocolId,
			to: r.protocol.id,
			optional: false,
		}),
	},
	ruleRun: {
		protocol: r.one.protocol({
			from: r.ruleRun.protocolId,
			to: r.protocol.id,
			optional: false,
		}),
	},
	meetingTypeAccess: {
		type: r.one.meetingType({
			from: r.meetingTypeAccess.typeId,
			to: r.meetingType.id,
			optional: false,
		}),
	},
	eventOutbox: {
		deliveries: r.many.outboxDelivery(),
	},
	outboxDelivery: {
		event: r.one.eventOutbox({
			from: r.outboxDelivery.eventId,
			to: r.eventOutbox.id,
			optional: false,
		}),
	},
	webhookEndpoint: {
		deliveries: r.many.webhookDelivery(),
	},
	webhookDelivery: {
		endpoint: r.one.webhookEndpoint({
			from: r.webhookDelivery.endpointId,
			to: r.webhookEndpoint.id,
			optional: false,
		}),
	},
	instanceExport: {
		file: r.one.storedFile({
			from: r.instanceExport.fileId,
			to: r.storedFile.id,
		}),
		requester: r.one.user({
			from: r.instanceExport.requestedBy,
			to: r.user.id,
		}),
	},
}));
