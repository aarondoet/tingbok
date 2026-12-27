import { expect, it } from "vitest";
import { errorText } from "./errors.ts";

it("gives the reason of a refused call, and the fallback for any other failure", () => {
	const refused = { body: { code: "action-refused", message: "Out of paper" } };
	expect(errorText(refused, "It failed.")).toBe("Out of paper");
	for (const other of [
		undefined,
		new Error("lost"),
		{ body: { code: "internal", message: "Internal error" } },
		{ body: { code: "action-refused" } },
	]) {
		expect(errorText(other, "It failed.")).toBe("It failed.");
	}
});
