import { describe, expect, it } from "vitest";
import {
	blocksPublish,
	blocksPublishing,
	DIAGNOSTIC_LEVELS,
	isSuppressible,
	parseRuleId,
} from "./diagnostics.ts";

describe("rule IDs", () => {
	it.each([
		["core/image-alt", "core", "image-alt"],
		["core/id2", "core", "id2"],
		[
			"builtin:attendance/same-name-guest",
			"builtin:attendance",
			"same-name-guest",
		],
		["acme:style/phrase", "acme:style", "phrase"],
	])("reads %s without an instance", (text, namespace, name) => {
		expect(parseRuleId(text)).toEqual({
			namespace,
			name,
			base: text,
		});
	});

	it("reads the instance of a dynamic plugin rule", () => {
		expect(parseRuleId("acme:style/phrase:asap")).toEqual({
			namespace: "acme:style",
			name: "phrase",
			instance: "asap",
			base: "acme:style/phrase",
		});
	});

	it("accepts an instance of 64 characters and rejects 65", () => {
		const sixtyFour = "a".repeat(64);
		const sixtyFive = "a".repeat(65);
		expect(parseRuleId(`acme:style/phrase:${sixtyFour}`)?.instance).toBe(
			sixtyFour,
		);
		expect(parseRuleId(`acme:style/phrase:${sixtyFive}`)).toBeUndefined();
	});

	it.each([
		"",
		"core",
		"/image-alt",
		"core/",
		"core/Image-alt",
		"core/image_alt",
		"core/image--alt",
		"core/-image",
		"core/image-",
		"core/image alt",
		"Core/image-alt",
		"builtin/attendance",
		"acme:style",
		"acme:style/",
		"acme:style/phrase:",
		"acme:style/phrase:Asap",
		"acme:style/phrase:-asap",
		"acme:style/phrase:a_b",
		"acme:style/phrase:a:b",
		"core/image-alt:asap",
		"acme:style/Phrase",
		"acme:style/phrase/extra",
	])("rejects %j", (text) => {
		expect(parseRuleId(text)).toBeUndefined();
	});
});

describe("levels", () => {
	it("orders the levels from the least to the most severe", () => {
		expect(DIAGNOSTIC_LEVELS).toEqual(["info", "warn", "error", "critical"]);
	});

	it.each([
		["info", false],
		["warn", false],
		["error", true],
		["critical", true],
	] as const)("blocksPublishing(%s) is %s", (level, expected) => {
		expect(blocksPublishing(level)).toBe(expected);
	});

	it.each([
		["info", undefined, false],
		["warn", undefined, false],
		["error", undefined, true],
		["error", { scope: "node" as const }, false],
		["error", { reason: "ok", scope: "node" as const }, false],
		["critical", undefined, true],
	] as const)(
		"blocksPublish(%s, suppression %j) is %s",
		(level, suppression, expected) => {
			expect(
				blocksPublish(
					suppression === undefined ? { level } : { level, suppression },
				),
			).toBe(expected);
		},
	);

	it("never lets a suppression stop a critical diagnostic from blocking", () => {
		expect(
			blocksPublish({ level: "critical", suppression: { scope: "node" } }),
		).toBe(true);
	});

	it.each([
		["info", true],
		["warn", true],
		["error", true],
		["critical", false],
	] as const)("isSuppressible(%s) is %s", (level, expected) => {
		expect(isSuppressible(level)).toBe(expected);
	});
});
