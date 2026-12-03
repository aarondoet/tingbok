import { isRedirect } from "@sveltejs/kit";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load as loadServer } from "./+page.server.ts";
import { load } from "./+page.ts";

useLocale("en");

const serverLoad = (locals: Partial<App.Locals>, path = "/account/sessions") =>
	loadServer({ locals, url: new URL(`http://localhost${path}`) } as never);

describe("the sessions page's data", () => {
	it("sends anonymous visitors to sign in and back here", () => {
		let thrown: unknown;
		try {
			serverLoad({}, "/account/sessions?x=1");
		} catch (error) {
			thrown = error;
		}
		expect(isRedirect(thrown)).toBe(true);
		expect(thrown).toMatchObject({
			status: 303,
			location: "/login?redirect=%2Faccount%2Fsessions%3Fx%3D1",
		});
	});

	it("lets a signed-in user in and gives the page its title", () => {
		expect(serverLoad({ user: { id: "u1" } as App.Locals["user"] })).toEqual(
			{},
		);
		const data = load({ data: {} } as never) as { title: () => string };
		expect(data.title()).toBe("Sessions");
	});
});
