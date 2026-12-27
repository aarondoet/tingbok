/* The settings of a meeting type: the actions behind the plugin's section of the type form. */
import {
	definePlugin,
	type PluginId,
	type ServerContext,
} from "@tingbok/plugin-sdk";
import {
	createTestHost,
	databaseFromEnv,
	type TestHost,
	type TestPlugin,
} from "@tingbok/plugin-sdk/testing";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import { useTestDatabase } from "../../../../tests/helpers/postgres.ts";
import en from "./messages/english.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_mail_", Object.keys(en)),
);

const PEOPLE = "builtin:people" as PluginId;
const MAIL = "builtin:mail" as PluginId;

const database = await useTestDatabase();
let host: TestHost;
let withoutPeople: TestHost;

const texts = sampleMessages("plugin_builtin_people_", [
	"title",
	"description",
]);
/** A registry with one person and one archived one. */
const fakePeople: TestPlugin = {
	manifest: definePlugin({
		id: PEOPLE,
		version: "0.6.0",
		apiVersion: "^0.0.0",
		title: texts.m.title as never,
		description: texts.m.description as never,
	}),
	server: {
		actions: {},
		setup: () => ({
			resolveHandle: async (handle: string) =>
				["ada", "old"].includes(handle)
					? { type: "person", personId: "P-1", archived: handle === "old" }
					: undefined,
		}),
	} as never,
};

/** A plugin that knows who holds an office. */
const offices: TestPlugin = {
	manifest: definePlugin({
		id: "example:offices",
		version: "1.0.0",
		apiVersion: "^0.0.0",
		title: texts.m.title as never,
		description: texts.m.description as never,
		dependencies: { required: { "builtin:mail": "*" } },
	}),
	server: {
		actions: {},
		setup: (ctx: ServerContext) => {
			const mail = ctx.plugins.get("builtin:mail")!;
			const resolve = async () => [];
			mail.registerRecipientType({
				id: "holder",
				label: texts.m.title as never,
				value: texts.m.description as never,
				resolve,
			});
			mail.registerRecipientType({
				id: "everyone",
				label: texts.m.title as never,
				resolve,
			});
		},
	} as never,
};

beforeAll(async () => {
	const plugin: TestPlugin = {
		manifest: (await import("./manifest.ts")).default,
		server: (await import("./server.ts")).default as never,
		migrations: fileURLToPath(new URL("./drizzle", import.meta.url)),
	};
	const options = {
		database: databaseFromEnv(database.env),
		types: [{ id: "board", name: "Board" }],
		languages: ["en", "de", "fr"],
	};
	host = await createTestHost({
		...options,
		plugins: [fakePeople, plugin, offices],
	});
	withoutPeople = await createTestHost({ ...options, plugins: [plugin] });
	expect([...host.failures, ...withoutPeople.failures]).toEqual([]);
});
afterAll(async () => {
	await host?.close();
	await withoutPeople?.close();
});

const run = (name: string, input: Record<string, unknown> = {}, on = host) =>
	on
		.db(MAIL)
		.transaction(async (tx) =>
			on
				.action(MAIL, name)!
				.def.handler(
					{ typeId: "board", ...input } as never,
					{ db: tx, actor: { kind: "user", id: "manager" } } as never,
				),
		);

it("is for those who manage the type", () => {
	for (const name of ["typeSettings", "saveTypeSettings"]) {
		expect(host.action(MAIL, name)!.def).toMatchObject({
			permission: "core:meeting-type.manage",
			meetingType: "typeId",
		});
	}
});

const empty = { subject: "", body: "" };
const UNSET = {
	recipients: [],
	dryRun: false,
	templates: {},
};
/** What the form gets: the stored settings and the languages of the instance. */
const withLanguages = (settings: object) => ({
	...settings,
	languages: ["en", "de", "fr"],
});
const entry = (target: string, access = "public") => ({ target, access });
const templates = {
	en: { subject: "Minutes", body: "See the PDF." },
	de: empty,
};

describe("the section of the meeting type form", () => {
	it("is empty at first", async () => {
		await expect(run("typeSettings")).resolves.toEqual(withLanguages(UNSET));
	});

	it("stores nothing while a recipient is neither an address nor a handle, or no template is complete", async () => {
		await expect(
			run("saveTypeSettings", {
				...UNSET,
				recipients: [entry("ada@example.org"), entry("ada"), entry("@")],
			}),
		).resolves.toEqual({
			invalid: [1, 2],
			noTemplate: true,
			broken: [],
			warnings: [],
		});
		await expect(
			run("saveTypeSettings", {
				...UNSET,
				recipients: [entry("ada@example.org")],
				templates: { en: { subject: "Minutes", body: "" }, de: empty },
			}),
		).resolves.toEqual({
			invalid: [],
			noTemplate: true,
			broken: [],
			warnings: [],
		});
		await expect(run("typeSettings")).resolves.toEqual(withLanguages(UNSET));
	});

	it("stores nothing while a template cannot be rendered, also beside a complete one", async () => {
		const broken = { ...templates, de: { subject: "{{", body: "{% nope %}" } };
		await expect(
			run("saveTypeSettings", {
				...UNSET,
				recipients: [entry("ada@example.org")],
				templates: broken,
			}),
		).resolves.toEqual({
			invalid: [],
			noTemplate: false,
			broken: [
				{
					language: "de",
					field: "subject",
					message: expect.stringContaining("not closed"),
				},
				{
					language: "de",
					field: "body",
					message: expect.stringContaining('"nope" not found'),
				},
			],
			warnings: [],
		});
		await expect(run("typeSettings")).resolves.toEqual(withLanguages(UNSET));
	});

	it("does not check the templates of a type without recipients, which the form does not show", async () => {
		const unused = {
			...UNSET,
			templates: { en: { subject: "{{", body: "" }, de: empty },
		};
		await expect(run("saveTypeSettings", unused)).resolves.toMatchObject({
			broken: [],
		});
		await expect(run("typeSettings")).resolves.toEqual(withLanguages(unused));
		await run("saveTypeSettings", UNSET);
	});

	it("stores handles that reach nobody now, and warns about them", async () => {
		const recipients = [
			entry("board@example.org", "internal"),
			entry("@ada"),
			entry("@old"),
			entry("@nobody"),
		];
		await expect(
			run("saveTypeSettings", { recipients, dryRun: true, templates }),
		).resolves.toEqual({
			invalid: [],
			noTemplate: false,
			broken: [],
			warnings: [
				{ target: "@old", reason: "archived" },
				{ target: "@nobody", reason: "unknown-handle" },
			],
		});
		await expect(run("typeSettings")).resolves.toEqual(
			withLanguages({ recipients, dryRun: true, templates }),
		);
	});

	it("takes a template in any language of the instance", async () => {
		const french = { fr: { subject: "Compte rendu", body: "Ci-joint." } };
		const recipients = [entry("board@example.org")];
		await expect(
			run("saveTypeSettings", { recipients, dryRun: false, templates: french }),
		).resolves.toMatchObject({ noTemplate: false, broken: [] });
		await expect(run("typeSettings")).resolves.toMatchObject({
			templates: french,
		});
		await run("saveTypeSettings", UNSET);
	});

	it("offers the recipients of other plugins by name, and warns about those nobody has", async () => {
		await expect(run("recipientTypes")).resolves.toEqual([
			{ key: "example:offices/everyone", label: expect.any(String) },
			{
				key: "example:offices/holder",
				label: expect.any(String),
				valueLabel: expect.any(String),
			},
		]);
		await expect(run("recipientTypes", {}, withoutPeople)).resolves.toEqual([]);
		await expect(
			run("saveTypeSettings", {
				recipients: [
					entry("example:offices/holder:Chair"),
					entry("example:gone/x"),
				],
				dryRun: false,
				templates,
			}),
		).resolves.toMatchObject({
			invalid: [],
			warnings: [{ target: "example:gone/x", reason: "unknown-type" }],
		});
		await run("saveTypeSettings", UNSET);
	});

	it("needs no template without recipients", async () => {
		await expect(run("saveTypeSettings", UNSET)).resolves.toMatchObject({
			noTemplate: false,
		});
		await expect(run("typeSettings")).resolves.toEqual(withLanguages(UNSET));
	});

	it("warns about every handle while the people plugin does not run", async () => {
		await expect(
			run(
				"saveTypeSettings",
				{ recipients: [entry("@ada")], dryRun: false, templates },
				withoutPeople,
			),
		).resolves.toMatchObject({
			warnings: [{ target: "@ada", reason: "people-unavailable" }],
		});
	});
});
