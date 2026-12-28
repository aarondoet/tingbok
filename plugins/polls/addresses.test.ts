import { expect, it } from "vitest";
import { readAddresses } from "./addresses.ts";

it("reads one address per line, with or without a name", () => {
	expect(
		readAddresses(
			'ada@x.example\n\n Ben Brandt <ben@x.example> \n"Curie, Cleo" <cleo@x.example>\n<dora@x.example>',
		),
	).toEqual({
		addresses: [
			{ address: "ada@x.example" },
			{ address: "ben@x.example", name: "Ben Brandt" },
			{ address: "cleo@x.example", name: "Curie, Cleo" },
			{ address: "dora@x.example" },
		],
	});
	expect(readAddresses("")).toEqual({ addresses: [] });
});

it("names the first line that is no address", () => {
	for (const line of ["Ada", "a@b", "Ada <ada>", "<a@x.example> <b@x.example>"])
		expect(readAddresses(`ok@x.example\n${line}`), line).toEqual({
			wrong: line,
		});
});
