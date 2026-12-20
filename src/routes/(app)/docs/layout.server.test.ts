import { expect, it, vi } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";

const groups = vi.hoisted(() => vi.fn());
vi.mock("#lib/server/docs/index.ts", () => ({
	docsLibrary: () => ({ groups }),
}));

import { load } from "./+layout.server.ts";

useLocale("en");

it("lists the pages in the reader's language, with the operations of the API among the developers'", () => {
	const page = { href: "/docs/a", title: "A", audience: "user" };
	groups.mockReturnValue([
		{ id: "user", pages: [page] },
		{ id: "developer", pages: [page] },
	]);
	const data = load({ locals: { i18n: { locale: "de" } } } as never);
	expect(groups).toHaveBeenCalledWith("de");
	expect(data).toEqual({
		docs: [
			{ id: "user", pages: [page] },
			{
				id: "developer",
				pages: [
					page,
					{
						href: "/docs/api",
						title: expect.stringContaining("REST API"),
						audience: "developer",
					},
				],
			},
		],
	});
});
