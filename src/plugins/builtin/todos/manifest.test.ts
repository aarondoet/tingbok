import { syntaxContributions } from "@tingbok/plugin-sdk";
import { describe, expect, it } from "vitest";
import manifest from "./manifest.ts";

describe("the identity of a todo", () => {
	it("is assigned by the server alone: the manifest's own gives none", async () => {
		const [todo] = syntaxContributions(manifest);
		await expect(todo!.identity!.assign({} as never)).resolves.toBeUndefined();
	});
});
