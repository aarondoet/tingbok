/*
 * The plugin's dataset (`ctx.datasets`): `accounts`, the calendar accounts of the users with their calendars, for
 * the export of a person's data. It never holds a secret. It stays out of the instance export and cannot be
 * purged: an account is its user's own setting. The accounts the instance shares belong to nobody and are left out.
 */
import {
	type DatasetRef,
	type Datasets,
	summarySection,
} from "@tingbok/plugin-sdk";
import { Temporal } from "@tingbok/plugin-sdk/time";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import * as v from "valibot";
import { m } from "./i18n.gen.js";
import type { ProviderEnv } from "./providers.ts";
import { account, calendar } from "./schema.ts";

const AccountData = v.object({
	label: v.string(),
	/** The calendar service, and what it knows of the account by field; its secrets are left out. */
	provider: v.string(),
	values: v.record(v.string(), v.string()),
	calendars: v.array(
		v.object({
			displayName: v.string(),
			href: v.string(),
			/** Whether the app shows its events, and whether it writes events to it. */
			pull: v.boolean(),
			push: v.boolean(),
			isDefault: v.boolean(),
		}),
	),
});

const refOf = (row: typeof account.$inferSelect): DatasetRef => ({
	id: row.id,
	at: Temporal.Instant.from(row.createdAt),
	// A user's account always has its owner (a check of the table).
	owners: { user: [row.ownerId!] },
});

export function registerDatasets(
	datasets: Datasets,
	{ providerOf }: Pick<ProviderEnv, "providerOf">,
): void {
	datasets.register({
		name: "accounts",
		label: m.accounts_heading,
		owners: ["user"],
		schemaVersion: 2,
		schema: AccountData,
		bulkExport: false,
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await db
				.select()
				.from(account)
				.where(
					and(
						eq(account.scope, "user"),
						cursor === undefined ? undefined : gt(account.id, cursor),
						owner === undefined ? undefined : eq(account.ownerId, owner.id),
						olderThan === undefined
							? undefined
							: lt(
									account.createdAt,
									olderThan.toString({ smallestUnit: "millisecond" }),
								),
					),
				)
				.orderBy(asc(account.id))
				.limit(limit + 1);
			const refs = rows.slice(0, limit).map(refOf);
			return {
				refs,
				...(rows.length > limit ? { cursor: refs.at(-1)!.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await db
				.select()
				.from(account)
				.where(and(eq(account.scope, "user"), inArray(account.id, [...ids])));
			const calendars = await db
				.select()
				.from(calendar)
				.where(inArray(calendar.accountId, [...ids]))
				.orderBy(asc(calendar.displayName), asc(calendar.id));
			return rows.map((row) => ({
				...refOf(row),
				updatedAt: Temporal.Instant.from(row.updatedAt),
				data: {
					label: row.label,
					provider: row.provider,
					values: row.values,
					calendars: calendars
						.filter((entry) => entry.accountId === row.id)
						.map(({ displayName, href, pull, push, isDefault }) => ({
							displayName,
							href,
							pull,
							push,
							isDefault,
						})),
				},
			}));
		},
		disclose: async ({ data }) => ({ data, others: 0, internal: 0 }),
		summarize({ data }, options) {
			const provider = providerOf(data.provider);
			return summarySection(m.export_account({ label: data.label }, options), [
				[
					m.account_service({}, options),
					provider?.label({}, options) ?? data.provider,
				],
				...Object.entries(data.values).map(([id, value]): [string, string] => [
					provider?.fields
						?.find((field) => field.id === id)
						?.label({}, options) ?? id,
					value,
				]),
				[
					m.export_calendars({}, options),
					data.calendars.map((entry) => entry.displayName).join(", "),
				],
			]);
		},
	});
}
