import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { isOutboundAllowList, outboundAllowList } from "./allow-list.ts";
import { NO_OUTBOUND_POLICY, parseOutboundPolicy } from "./policy.ts";

describe("the outbound allow-list schema", () => {
	it("gives the parsed policy of a valid list, with spaces around the value removed", () => {
		expect(v.parse(outboundAllowList, " http://budget1 , *.lan ")).toEqual(
			parseOutboundPolicy("http://budget1,*.lan"),
		);
		expect(v.parse(outboundAllowList, "*")).toEqual(parseOutboundPolicy("*"));
	});

	it("gives the empty policy when the variable is unset or empty", () => {
		expect(v.parse(outboundAllowList, undefined)).toEqual(NO_OUTBOUND_POLICY);
		expect(v.parse(outboundAllowList, "  ")).toEqual(NO_OUTBOUND_POLICY);
	});

	it("reports every entry that cannot be read as an issue", () => {
		const result = v.safeParse(outboundAllowList, "host/path,https://*");
		expect(result.success).toBe(false);
		expect(result.issues?.map((issue) => issue.message)).toEqual([
			expect.stringContaining('"host/path" is not'),
			'"https://*" is not allowed: write * on its own for every private address',
		]);
	});

	it("is marked as the outbound allow-list, and nothing else is", () => {
		expect(isOutboundAllowList(outboundAllowList)).toBe(true);
		expect(isOutboundAllowList(v.string())).toBe(false);
		expect(isOutboundAllowList(undefined)).toBe(false);
		expect(isOutboundAllowList("outbound")).toBe(false);
	});
});
