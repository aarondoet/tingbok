import { afterAll, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import type { Cookies } from "@sveltejs/kit";
import { configFor } from "../../../tests/helpers/db.ts";
import { useLocale } from "../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../tests/helpers/postgres.ts";
import { submitForm } from "../../../tests/helpers/remote-functions.ts";
import { db, startDatabase, stopDatabase } from "#lib/server/db/index.ts";
import { user } from "#lib/server/db/schema/index.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { LocaleChoice } from "./locale.schema.ts";
import { setLocale } from "./locale.remote.ts";

vi.mock("$app/server", () => import("../../../tests/helpers/app-server.ts"));

useLocale("en");

const testDatabase = await useTestDatabase();
const config = configFor(testDatabase);
await startDatabase(config, { log: { info: () => {}, fatal: () => {} } });
startPermissions(config);
afterAll(async () => {
	stopPermissions();
	await stopDatabase();
});

async function addUser(email: string, locale: string): Promise<string> {
	const [created] = await db()
		.insert(user)
		.values({ name: "Ida", email, locale })
		.returning({ id: user.id });
	return created!.id;
}

function cookieSink() {
	return { set: vi.fn() } as unknown as Cookies & {
		set: ReturnType<typeof vi.fn>;
	};
}

describe("LocaleChoice", () => {
	it("accepts canonical BCP 47 tags and rejects non-canonical or invalid tags", () => {
		expect(v.safeParse(LocaleChoice, { locale: "de" }).success).toBe(true);
		expect(v.safeParse(LocaleChoice, { locale: "en-US" }).success).toBe(true);
		expect(v.safeParse(LocaleChoice, { locale: "en-us" }).success).toBe(false);
		expect(v.safeParse(LocaleChoice, { locale: "not a locale" }).success).toBe(
			false,
		);
		expect(v.safeParse(LocaleChoice, { locale: "" }).success).toBe(false);
	});
});

describe("setLocale", () => {
	it("stores a signed-in user's choice and syncs the locale cookie", async () => {
		const userId = await addUser("locale-form@example.org", "en");
		const cookies = cookieSink();
		const locals = {
			user: {
				id: userId,
				name: "Ida",
				email: "locale-form@example.org",
				locale: "en",
				groups: new Set<string>(),
			},
		};
		expect(
			await submitForm(
				setLocale,
				{ locale: "de" },
				{ locals, event: { cookies }, database: db() },
			),
		).toEqual({ result: undefined });
		expect(
			await db().query.user.findFirst({ where: { id: userId } }),
		).toMatchObject({ locale: "de" });
		expect(cookies.set).toHaveBeenCalledWith(
			"locale",
			"de",
			expect.objectContaining({ path: "/", httpOnly: true }),
		);
	});

	it("lets an anonymous visitor choose a language through the cookie only", async () => {
		const cookies = cookieSink();
		expect(
			await submitForm(
				setLocale,
				{ locale: "de" },
				{ event: { cookies }, database: db() },
			),
		).toEqual({ result: undefined });
		expect(cookies.set).toHaveBeenCalledWith(
			"locale",
			"de",
			expect.objectContaining({ path: "/" }),
		);
	});

	it("reports an unavailable locale without changing the user or cookie", async () => {
		const userId = await addUser("locale-unavailable@example.org", "en");
		const cookies = cookieSink();
		const outcome = await submitForm(
			setLocale,
			{ locale: "ja" },
			{
				locals: {
					user: {
						id: userId,
						name: "Ida",
						email: "locale-unavailable@example.org",
						locale: "en",
						groups: new Set<string>(),
					},
				},
				event: { cookies },
				database: db(),
			},
		);
		expect(outcome).toEqual({
			issues: [
				{ message: "This language is not available.", path: ["locale"] },
			],
		});
		expect(
			await db().query.user.findFirst({ where: { id: userId } }),
		).toMatchObject({ locale: "en" });
		expect(cookies.set).not.toHaveBeenCalled();
	});

	it("reports a non-canonical locale as a field issue before opening a transaction", async () => {
		const cookies = cookieSink();
		expect(
			await submitForm(
				setLocale,
				{ locale: "en-us" },
				{ event: { cookies }, database: db() },
			),
		).toEqual({
			issues: [
				{ message: "This language is not available.", path: ["locale"] },
			],
		});
		expect(cookies.set).not.toHaveBeenCalled();
	});
});
