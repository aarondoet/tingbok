import { describe, expect, it } from "vitest";
import { publicDecisionOf } from "./decision.ts";
import type { StoredOccurrence } from "./view.ts";

const at = (
	protocolId: string,
	startsAt: string,
	values: StoredOccurrence["values"],
	access: "public" | "internal" = "public",
	draft = false,
): StoredOccurrence & { draft: boolean } => ({
	protocolId,
	position: 0,
	access,
	startsAt,
	typeId: "board",
	draft,
	values,
});

describe("publicDecisionOf", () => {
	it("is undecided without a status", () => {
		expect(publicDecisionOf([])).toEqual({});
		expect(publicDecisionOf([at("p-1", "2027-01-04", {})])).toEqual({});
	});

	it("takes the last public occurrence that changed the status", () => {
		expect(
			publicDecisionOf([
				at("p-1", "2027-01-04T19:00", { status: "declined" }),
				at("p-2", "2027-02-01", { status: "accepted" }),
				at("p-3", "2027-03-01", { status: "accepted" }),
				at("p-4", "2027-04-05", {}),
			]),
		).toEqual({ status: "accepted", protocolId: "p-2", date: "2027-02-01" });
	});

	it("never counts an internal occurrence", () => {
		expect(
			publicDecisionOf([
				at("p-1", "2027-01-04", { status: "accepted" }, "internal"),
			]),
		).toEqual({});
		expect(
			publicDecisionOf([
				at("p-1", "2027-01-04", { status: "declined" }),
				at("p-2", "2027-02-01", { status: "accepted" }, "internal"),
			]),
		).toEqual({ status: "declined", protocolId: "p-1", date: "2027-01-04" });
	});

	it("never counts an occurrence in an unpublished protocol", () => {
		expect(
			publicDecisionOf([
				at("p-1", "2027-01-04", { status: "declined" }),
				at("p-2", "2027-02-01", { status: "accepted" }, "public", true),
			]),
		).toEqual({ status: "declined", protocolId: "p-1", date: "2027-01-04" });
	});
});
