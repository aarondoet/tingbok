import { expect, it } from "vitest";
import { referenceLink } from "./nodes.ts";

it("makes a link with a text", () => {
	expect(referenceLink("T-1", "/x/acme/t/1")).toEqual({
		type: "link",
		access: "public",
		url: "/x/acme/t/1",
		children: [{ type: "text", access: "public", value: "T-1" }],
	});
});
