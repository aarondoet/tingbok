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
}));
