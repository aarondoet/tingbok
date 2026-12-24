import { describe, expect, it } from "vitest";
import { disclosedEntry } from "./account-datasets.ts";

const ADA = "u-ada";
const MAX = "u-max";
const subject = { user: [ADA], person: ["P-1", "P-2"] };
const entry = (values: Partial<Parameters<typeof disclosedEntry>[0]>) => ({
	action: "core:test.done",
	actorKind: "user",
	actorId: ADA,
	targetKind: null,
	targetId: null,
	metadata: { note: "detail" },
	ip: "192.0.2.1",
	userAgent: "Vitest",
	...values,
});

describe("the audit entries of a person export", () => {
	it("gives an act on oneself in full", () => {
		const own = entry({ targetKind: "user", targetId: ADA });
		expect(disclosedEntry(own, subject)).toEqual({ data: own, others: 0 });
	});

	it("gives one's own act on something else without its details", () => {
		const own = entry({ targetKind: "protocol", targetId: "r-1" });
		expect(disclosedEntry(own, subject)).toEqual({
			data: { ...own, metadata: null },
			others: 0,
		});
	});

	it("does not say whom one acted on", () => {
		for (const target of [
			{ targetKind: "user", targetId: MAX },
			{ targetKind: "builtin:people", targetId: "P-9" },
		]) {
			expect(disclosedEntry(entry(target), subject)).toMatchObject({
				data: { actorId: ADA, targetId: null, metadata: null },
				others: 1,
			});
		}
	});

	it("does not say who acted on the person, nor from where", () => {
		for (const target of [
			{ targetKind: "user", targetId: ADA },
			{ targetKind: "builtin:people", targetId: "P-2" },
		]) {
			expect(
				disclosedEntry(entry({ ...target, actorId: MAX }), subject),
			).toMatchObject({
				data: {
					...target,
					actorId: null,
					ip: null,
					userAgent: null,
					metadata: { note: "detail" },
				},
				others: 1,
			});
		}
	});

	it("names a plugin or the system as the actor", () => {
		const target = { targetKind: "builtin:people", targetId: "P-1" };
		expect(
			disclosedEntry(
				entry({ ...target, actorKind: "plugin", actorId: "builtin:people" }),
				subject,
			),
		).toMatchObject({ data: { actorId: "builtin:people" }, others: 0 });
		expect(
			disclosedEntry(
				entry({ ...target, actorKind: "system", actorId: null }),
				subject,
			),
		).toMatchObject({ data: { actorId: null }, others: 0 });
	});

	it("knows no account or no person when the subject has none", () => {
		const about = { targetKind: "builtin:people", targetId: "P-1" };
		expect(disclosedEntry(entry(about), {})).toMatchObject({
			data: { actorId: null, targetId: null },
			others: 2,
		});
	});
});
