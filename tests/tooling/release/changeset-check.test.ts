import { describe, expect, it } from "vitest";
import {
	changedPlugins,
	checkChangeset,
} from "../../../scripts/release/changeset-check.ts";

describe("checkChangeset", () => {
	it("passes with an added changeset", () => {
		expect(
			checkChangeset([], ["src/a.ts", ".changeset/brave-owls-sing.md"]),
		).toEqual({
			ok: true,
			message: "Changeset: .changeset/brave-owls-sing.md",
		});
	});

	it("passes with the no-changeset label", () => {
		expect(checkChangeset(["docs", "no-changeset"], ["src/a.ts"]).ok).toBe(
			true,
		);
	});

	it("needs a changeset for each official plugin it changes", () => {
		const added = [".changeset/brave-owls-sing.md"];
		const changed = changedPlugins([
			"plugins/feeds/server.ts",
			"plugins/feeds/client.ts",
			"plugins/chat/chat.test.ts",
			"plugins/chat/tests/e2e/chat.test.ts",
			"plugins/chat/README.md",
			"plugins/README.md",
			"src/plugins/builtin/mail/server.ts",
		]);
		expect(changed).toEqual(["@tingbok/plugin-feeds"]);

		const app = checkChangeset([], added, {
			changed,
			named: new Set(["tingbok"]),
		});
		expect(app.ok).toBe(false);
		expect(app.message).toContain("none of its changesets names it");
		expect(app.message).toContain("@tingbok/plugin-feeds");
		expect(
			checkChangeset([], added, {
				changed,
				named: new Set(["tingbok", "@tingbok/plugin-feeds"]),
			}).ok,
		).toBe(true);
		expect(
			checkChangeset(["no-changeset"], [], { changed, named: new Set() }).ok,
		).toBe(true);
	});

	it("fails without either, explaining what to do", () => {
		const result = checkChangeset(
			["docs"],
			["src/a.ts", ".changeset/README.md", ".changeset/config.json"],
		);
		expect(result.ok).toBe(false);
		expect(result.message).toMatch(/npm run changeset/);
		expect(result.message).toMatch(/no-changeset/);
	});
});
