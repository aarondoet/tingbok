/*
 * What core's datasets share (ADR 0072): the handlers over rows read in the order of their id, and the
 * disclosure of a record that is about its owner alone.
 */
import type {
	DatasetDefinition,
	DatasetDisclosure,
	DatasetQuery,
	DatasetRecord,
	DatasetRef,
} from "@tingbok/plugin-sdk";
import { Temporal } from "#lib/time/temporal.ts";
import type { Transaction } from "../db/client.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The handlers of a dataset whose rows are read in the order of their id. */
export type Source<Row> = {
	/** The rows after `after`, by id, at most `limit`; only those of the owner when the query names one. */
	page(
		tx: Transaction,
		range: {
			after: string | undefined;
			limit: number;
			owner: DatasetQuery["owner"];
		},
	): Promise<Row[]>;
	/** The rows with these ids. */
	byIds(tx: Transaction, ids: string[]): Promise<Row[]>;
	ref(row: Row): DatasetRef;
	/** The records of rows, with what they need from other tables. */
	records(tx: Transaction, rows: Row[]): Promise<DatasetRecord[]>;
};

/** Core's handlers get core's own transaction: the runner's `transact` opens it for the source `core`. */
export const own = (db: unknown): Transaction => db as Transaction;

export function handlersOf<Row>(
	source: Source<Row>,
): Pick<DatasetDefinition, "list" | "export"> {
	return {
		async list({ cursor, limit, owner, olderThan }, { db }) {
			const rows = await source.page(own(db), {
				after: cursor,
				limit: limit + 1,
				owner,
			});
			const refs = rows.slice(0, limit).map((row) => source.ref(row));
			const last = refs.at(-1);
			return {
				refs: refs.filter(
					(ref) =>
						olderThan === undefined ||
						Temporal.Instant.compare(ref.at, olderThan) < 0,
				),
				...(rows.length > limit && last ? { cursor: last.id } : {}),
			};
		},
		async export(ids, { db }) {
			const rows = await source.byIds(own(db), [...ids]);
			return source.records(own(db), rows);
		},
	};
}

/** A small table read whole: its rows in the order of their id, cut to the asked range. */
export function wholeTable<Row>(
	all: (tx: Transaction) => Promise<Row[]>,
	idOf: (row: Row) => string,
	/** Whether the owner a query names owns the row; a dataset with owners must give it. */
	owns?: (row: Row, ownerId: string) => boolean,
): Pick<Source<Row>, "page" | "byIds"> {
	return {
		async page(tx, { after, limit, owner }) {
			return (
				(await all(tx))
					// The runner refuses an owner for a dataset that names no owner kind.
					.filter((row) => owner === undefined || owns!(row, owner.id))
					.map((row) => ({ row, id: idOf(row) }))
					.sort((a, b) => Number(a.id > b.id) - Number(a.id < b.id))
					.filter(({ id }) => after === undefined || id > after)
					.slice(0, limit)
					.map(({ row }) => row)
			);
		},
		async byIds(tx, ids) {
			const asked = new Set(ids);
			return (await all(tx)).filter((row) => asked.has(idOf(row)));
		},
	};
}

export const uuids = (ids: string[]) => ids.filter((id) => UUID.test(id));
export const text = (value: { toString(): string } | null) =>
	value === null ? null : value.toString();

/** The disclosure of a record that names nobody but its owner and holds no protocol text. */
export const whole = async <T>({
	data,
}: {
	data: T;
}): Promise<DatasetDisclosure<T>> => ({ data, others: 0, internal: 0 });
