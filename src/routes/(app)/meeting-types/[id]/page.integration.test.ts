import { isHttpError, isRedirect } from "@sveltejs/kit";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { configFor } from "../../../../../tests/helpers/db.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import { useTestDatabase } from "../../../../../tests/helpers/postgres.ts";
import { closePluginPools } from "#lib/plugin-runtime/db.ts";
import { startPluginActivation } from "#lib/plugin-runtime/live.ts";
import { startBus, stopBus } from "#lib/server/bus/index.ts";
import { loginPath } from "#lib/server/auth/redirect.ts";
import {
	db,
	startDatabase,
	stopDatabase,
	transaction,
} from "#lib/server/db/index.ts";
import { migrateDatabase } from "#lib/server/db/migrate.ts";
import { meetingType, protocol } from "#lib/server/db/schema/index.ts";
import { replaceAccessLists } from "#lib/server/meeting-types/admin.ts";
import {
	startPermissions,
	stopPermissions,
} from "#lib/server/permissions/index.ts";
import { load } from "./+page.server.ts";
import { noHooks } from "../../../../../tests/helpers/hooks.ts";

vi.mock(
	"$app/server",
	() => import("../../../../../tests/helpers/app-server.ts"),
);

useLocale("en");

const database = await useTestDatabase();
const config = configFor(database);
vi.mock("#lib/server/startup.ts", () => ({
	config: () => ({ seoNoindex: undefined }),
}));
const silent = {
	info: () => {},
	warn: () => {},
	error: () => {},
	fatal: () => {},
};

let privateId = "";
let openId = "";
let ruledId = "";

beforeAll(async () => {
	await migrateDatabase(config.db);
	await startDatabase(config, { log: silent as never });
	await startBus(config, { log: silent as never });
	startPermissions(config);
	await startPluginActivation();
	const [open, closed, ruled] = await db()
		.insert(meetingType)
		.values([
			{ name: "Open council", shortName: "Oc" },
			{ name: "Private board", shortName: "Pb" },
			{
				name: "Ruled council",
				shortName: "Rc",
				rules: [
					{
						id: "r1",
						enabled: true,
						trigger: { kind: "example:gone/arrived", config: {} },
						action: { id: "example:gone/greet", config: {} },
					},
				],
			},
		])
		.returning({ id: meetingType.id, name: meetingType.name });
	openId = open!.id;
	privateId = closed!.id;
	ruledId = ruled!.id;
	await transaction((tx) =>
		replaceAccessLists(
			tx,
			closed!.id,
			{ public: ["chair"], internal: [], editorial: [], manage: ["chair"] },
			{ hooks: noHooks, actor: { kind: "system" } },
		),
	);
});
afterAll(async () => {
	stopPermissions();
	await closePluginPools();
	await stopBus();
	await stopDatabase();
});

const admin = {
	user: {
		id: "00000000-0000-4000-8000-0000000000a1",
		name: "Ada",
		email: "ada@example.org",
		locale: "en",
		groups: new Set([config.auth.groups.adminGroup]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000a2" },
	i18n: { locale: "en" },
};
const chair = {
	user: {
		id: "00000000-0000-4000-8000-0000000000c1",
		name: "Cleo",
		email: "cleo@example.org",
		locale: "en",
		groups: new Set(["chair"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000c2" },
	i18n: { locale: "en" },
};
const member = {
	user: {
		id: "00000000-0000-4000-8000-0000000000b1",
		name: "Max",
		email: "max@example.org",
		locale: "en",
		groups: new Set(["member"]),
	},
	session: { id: "00000000-0000-4000-8000-0000000000b2" },
	i18n: { locale: "en" },
};

const url = (id: string) => new URL(`http://localhost/meeting-types/${id}`);

/** Loads the settings page of a type for a signed-in local, as the page does. */
function loadFor(locals: object, id: string) {
	return load({ locals, url: url(id), params: { id } } as never) as Promise<
		Awaited<ReturnType<typeof load>> & {
			id: string;
			name: string;
			admin: boolean;
			hasProtocols: boolean;
			access: Record<"public" | "internal" | "editorial" | "manage", string[]>;
			groups: { name: string; seen: boolean }[];
			languages: { tag: string; label: string }[];
			instanceIndexing: string;
			settings: { name: string };
			rules: { kind: string; action: string }[];
			ruleTriggers: unknown[];
			ruleActions: unknown[];
		}
	>;
}

/** Runs `fn` and returns the HTTP error it throws. */
async function httpErrorOf(fn: () => unknown): Promise<{ status: number }> {
	try {
		await fn();
	} catch (error) {
		if (isHttpError(error)) return { status: error.status };
		throw error;
	}
	throw new Error("expected an HTTP error");
}

describe("the meeting type settings page", () => {
	it("sends a visitor who is not signed in to the sign-in page", async () => {
		const thrown = await Promise.resolve(
			load({
				locals: { i18n: { locale: "en" } },
				url: url(privateId),
				params: { id: privateId },
			} as never),
		).catch((error: unknown) => error);
		expect(isRedirect(thrown)).toBe(true);
		expect((thrown as { location: string }).location).toBe(
			loginPath(`/meeting-types/${privateId}`),
		);
	});

	it("is not found for an address that is not an id", async () => {
		expect(await httpErrorOf(() => loadFor(admin, "not-an-id"))).toEqual({
			status: 404,
		});
	});

	it("is refused for a type that does not exist, even to an administrator", async () => {
		expect(
			await httpErrorOf(() =>
				loadFor(admin, "00000000-0000-4000-8000-00000000ffff"),
			),
		).toEqual({ status: 403 });
	});

	it("is refused to a member who may not manage the type", async () => {
		expect(await httpErrorOf(() => loadFor(member, privateId))).toEqual({
			status: 403,
		});
	});

	it("shows the settings and the access lists to the chair, without the administrator's parts", async () => {
		const data = await loadFor(chair, privateId);
		expect(data).toMatchObject({
			id: privateId,
			name: "Private board",
			admin: false,
			hasProtocols: false,
			access: {
				public: ["chair"],
				internal: [],
				editorial: [],
				manage: ["chair"],
			},
			groups: [],
			instanceIndexing: "index",
		});
		expect(data.settings.name).toBe("Private board");
		expect(data.languages).toContainEqual({
			tag: "en",
			label: expect.any(String),
		});
	});

	it("offers a type's own trigger and action beside core's, also when their plugin is off", async () => {
		const data = await loadFor(admin, ruledId);
		expect(data.rules).toMatchObject([
			{ kind: "example:gone/arrived", action: "example:gone/greet" },
		]);
		const offered = JSON.stringify([data.ruleTriggers, data.ruleActions]);
		expect(offered).toContain("example:gone/arrived");
		expect(offered).toContain("example:gone/greet");
	});

	it("shows the administrator the group suggestions, and whether the type has protocols", async () => {
		await db()
			.insert(protocol)
			.values({ slug: "pb-2027-01-04", typeId: openId });
		const open = await loadFor(admin, openId);
		expect(open).toMatchObject({ admin: true, hasProtocols: true });
		const closed = await loadFor(admin, privateId);
		expect(closed).toMatchObject({ admin: true, hasProtocols: false });
		expect(Array.isArray(closed.groups)).toBe(true);
	});
});
