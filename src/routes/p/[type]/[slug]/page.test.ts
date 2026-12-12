import { expect, it } from "vitest";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { load } from "./+page.ts";

useLocale("en");

it("is titled with the type and the date and keeps the server data", () => {
	const data = load({
		data: { slug: "b-2026-12-24", typeName: "Board", date: "2026-12-24" },
	} as never) as { title: () => string; slug: string };
	expect(data.title()).toBe("Board, 2026-12-24");
	expect(data.slug).toBe("b-2026-12-24");
});
