/*
 * The schema test of the protocol events (§10.7): every core event's data holds metadata and links
 * only. The schemas are strict, so a field the registry does not name (document text, an internal
 * title) is refused, and the label is built from the meeting type's name and the date.
 */
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
	CORE_WEBHOOK_EVENTS,
	protocolData,
	protocolTitle,
	typeOfCoreEvent,
} from "./events.ts";

const facts = {
	protocolId: "0194f0a0-0000-7000-8000-000000000001",
	slug: "board-2026-12-15",
	typeId: "0194f0a0-0000-7000-8000-000000000002",
	typeName: "Board meeting",
	date: "2026-12-15",
};
const attachmentId = "0194f0a0-0000-7000-8000-000000000003";

describe("the protocol data", () => {
	it("labels a protocol with its type's name and its date", () => {
		expect(protocolTitle(facts)).toBe("Board meeting, 2026-12-15");
		expect(protocolTitle({ ...facts, date: null })).toBe("Board meeting");
	});

	it("builds an absolute link from the public URL, with or without a trailing slash", () => {
		const data = protocolData(facts, "https://example.org/");
		expect(data).toEqual({
			protocolId: facts.protocolId,
			typeId: facts.typeId,
			title: "Board meeting, 2026-12-15",
			date: "2026-12-15",
			url: "https://example.org/protocols/board-2026-12-15",
		});
		expect(protocolData(facts, "https://example.org/sub").url).toBe(
			"https://example.org/sub/protocols/board-2026-12-15",
		);
	});
});

describe("the core event schemas", () => {
	const data = protocolData(facts, "https://example.org");
	const samples: Record<string, unknown> = {
		"protocol.created": data,
		"protocol.status-changed": { ...data, from: "planned", to: "in-progress" },
		"protocol.published": data,
		"protocol.unpublished": data,
		"protocol.deleted": data,
		"agenda.locked": { ...data, lockedAt: "2026-12-15T10:00:00Z" },
		"attachment.added": { ...data, attachmentId, access: "internal" },
		"plugin.enabled": { pluginId: "builtin:todos", version: "1.0.0" },
	};

	it("has one entry per event the spec lists, each with a unique outbox name", () => {
		expect(CORE_WEBHOOK_EVENTS.map((event) => event.type).sort()).toEqual(
			Object.keys(samples).sort(),
		);
		const outbox = CORE_WEBHOOK_EVENTS.map((event) => event.outbox);
		expect(new Set(outbox).size).toBe(outbox.length);
	});

	it.each(CORE_WEBHOOK_EVENTS.map((event) => [event.type, event] as const))(
		"accepts the data of %s",
		(type, event) => {
			expect(v.safeParse(event.schema, samples[type]).success).toBe(true);
		},
	);

	it.each(CORE_WEBHOOK_EVENTS.map((event) => [event.type, event] as const))(
		"refuses a field the registry does not name, on %s",
		(type, event) => {
			const extra = { ...(samples[type] as object), body: "document text" };
			expect(v.safeParse(event.schema, extra).success).toBe(false);
		},
	);

	it("refuses a protocol event that carries a non-date or a non-link", () => {
		const schema = CORE_WEBHOOK_EVENTS[0]!.schema;
		expect(v.safeParse(schema, { ...data, date: "15.12.2026" }).success).toBe(
			false,
		);
		expect(v.safeParse(schema, { ...data, url: "not a url" }).success).toBe(
			false,
		);
	});

	it("maps an outbox name to its receiver type", () => {
		expect(typeOfCoreEvent("core:protocol.status-change")).toBe(
			"protocol.status-changed",
		);
		expect(typeOfCoreEvent("core:nope")).toBeUndefined();
	});
});
