import { referenceLink, syntaxContributions } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import manifest from "./manifest.ts";

describe("the identity of a todo", () => {
	it("is assigned by the server alone: the manifest's own gives none", async () => {
		const [todo] = syntaxContributions(manifest);
		await expect(todo!.identity!.assign({} as never)).resolves.toBeUndefined();
	});

	it("shows a reference as a link to the todo, and leaves what is no todo's ID alone", () => {
		const [todo] = syntaxContributions(manifest);
		const context = { locale: "en", timeZone: "UTC" };
		expect(todo!.identity!.resolve!("T-17", context)).toEqual(
			referenceLink("T-17", "/x/builtin/todos/T-17"),
		);
		expect(todo!.identity!.resolve!("T-x", context)).toBeUndefined();
	});
});
