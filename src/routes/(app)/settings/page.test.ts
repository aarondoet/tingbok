import { isRedirect } from "@sveltejs/kit";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import { load as loadServer } from "./+page.server.ts";
import { load } from "./+page.ts";

useLocale("en");

const serverLoad = (locals: Partial<App.Locals>, path = "/settings") =>
	loadServer({ locals, url: new URL(`http://localhost${path}`) } as never);

describe("the settings page's data", () => {
	it("sends anonymous visitors to sign in and back here", () => {
		let thrown: unknown;
		try {
			serverLoad({}, "/settings?tab=language");
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown)).toBe(true);
		expect(thrown).toMatchObject({
			status: 303,
			location: "/login?redirect=%2Fsettings%3Ftab%3Dlanguage",
		});
	});

	it("provides the saved locale and page title to a signed-in user", () => {
		expect(
			serverLoad({ user: { id: "u1", locale: "de" } as App.Locals["user"] }),
		).toEqual({ currentLocale: "de" });
		const data = load({ data: {} } as never) as { title: () => string };
		expect(data.title()).toBe("Settings");
	});
});
