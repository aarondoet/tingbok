import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { user } from "./auth.ts";
import { apiKey } from "./api-key.ts";
import {
	documentAttribution,
	documentState,
	documentUpdate,
	documentVersion,
} from "./collab.ts";
import { protocol } from "./protocol.ts";

describe("the collaboration log's schema", () => {
	it("cascades from a protocol to its log, state and versions", () => {
		for (const table of [documentUpdate, documentState, documentVersion]) {
			expect(
				getTableConfig(table).foreignKeys.map((key) => [
					key.reference().foreignTable,
					key.onDelete,
				]),
			).toContainEqual([protocol, "cascade"]);
		}
	});

	it("keeps an update's and a version's author when the user is deleted, without the author", () => {
		expect(
			getTableConfig(documentUpdate).foreignKeys.map((key) => [
				key.reference().foreignTable,
				key.onDelete,
			]),
		).toEqual([
			[protocol, "cascade"],
			[user, "set null"],
			[apiKey, "no action"],
		]);
		expect(
			getTableConfig(documentVersion).foreignKeys.map((key) => [
				key.reference().foreignTable,
				key.onDelete,
			]),
		).toEqual([
			[protocol, "cascade"],
			[documentVersion, "set null"],
			[user, "set null"],
		]);
	});

	it("names the check constraints of the actor and the version kind", () => {
		expect(
			getTableConfig(documentUpdate).checks.map((check) => check.name),
		).toEqual(["document_update_actor", "document_update_api_key"]);
		expect(
			getTableConfig(documentVersion).checks.map((check) => check.name),
		).toEqual(["document_version_kind"]);
	});

	it("keeps an attribution's author without the user, and names its actor check", () => {
		const attribution = getTableConfig(documentAttribution);
		expect(
			attribution.foreignKeys.map((key) => [
				key.reference().foreignTable,
				key.onDelete,
			]),
		).toEqual([
			[protocol, "cascade"],
			[user, "set null"],
			[apiKey, "no action"],
		]);
		expect(attribution.checks.map((check) => check.name)).toEqual([
			"document_attribution_actor",
			"document_attribution_api_key",
		]);
		expect(
			attribution.primaryKeys[0]?.columns.map((column) => column.name),
		).toEqual(["protocol_id", "update_id"]);
	});

	it("keys the state by protocol and refers to the protocol only", () => {
		const state = getTableConfig(documentState);
		expect(state.primaryKeys).toHaveLength(0);
		expect(state.columns.find((column) => column.primary)?.name).toBe(
			"protocol_id",
		);
		expect(
			state.foreignKeys.map((key) => key.reference().foreignTable),
		).toEqual([protocol]);
	});

	it("stores an update's bytes as they were written and reads them back", () => {
		const bytes = new Uint8Array([0, 1, 254, 255]);
		const column = documentUpdate.update;
		const stored = column.mapToDriverValue(bytes);
		expect(Buffer.isBuffer(stored)).toBe(true);
		expect(column.mapFromDriverValue(stored)).toEqual(bytes);
	});
});
