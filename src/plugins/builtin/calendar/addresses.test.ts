import { describe, expect, it } from "vitest";
import { readAddresses } from "./addresses.ts";

describe("readAddresses", () => {
	it("reads one address per line, with or without a name", () => {
		expect(
			readAddresses(
				' anna@example.org \n\nBen Example <ben@example.org>\n"Cleo, C." <cleo@example.org>\n<dora@example.org>',
			),
		).toEqual({
			addresses: [
				{ address: "anna@example.org" },
				{ address: "ben@example.org", name: "Ben Example" },
				{ address: "cleo@example.org", name: "Cleo, C." },
				{ address: "dora@example.org" },
			],
		});
		expect(readAddresses(" \n")).toEqual({ addresses: [] });
	});

	it("takes several addresses of one line", () => {
		expect(
			readAddresses("a@example.org, b@example.org; c@example.org"),
		).toEqual({
			addresses: ["a", "b", "c"].map((name) => ({
				address: `${name}@example.org`,
			})),
		});
	});

	it.each(["nobody", "a b@example.org", "Ann <ann>", "<", "a@b"])(
		"names the line %s, which is no address",
		(line) => {
			expect(readAddresses(`x@example.org\n${line}`)).toEqual({ wrong: line });
		},
	);
});
