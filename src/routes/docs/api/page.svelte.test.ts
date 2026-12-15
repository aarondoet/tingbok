import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import type { GroupView } from "#lib/api-docs.ts";
import ApiDocsPage from "./+page.svelte";

const state = vi.hoisted(() => ({
	page: {
		status: 200,
		url: new URL("http://localhost/docs/api"),
		data: {
			i18n: { locale: "en", sources: [0], epoch: 0 },
			timeZone: "UTC",
			languages: [{ locale: "en", label: "English 100 %" }],
			version: "1.2.3",
			user: null,
		},
	},
}));
vi.mock("$app/state", () => state);

const groups: GroupView[] = [
	{
		tag: "protocols",
		endpoints: [
			{
				method: "GET",
				path: "/api/v1/protocols/{id}/markdown",
				summary: "Read the protocol's text as Markdown",
				permission: "core:protocol.read",
				access: "both",
			},
			{
				method: "GET",
				path: "/api/v1/protocols/{id}/history",
				summary: "List the protocol's saved versions",
				permission: undefined,
				access: "session",
			},
		],
	},
	{
		tag: "plugin builtin:mail",
		endpoints: [
			{
				method: "POST",
				path: "/api/v1/plugins/builtin/mail/send",
				summary: "",
				permission: undefined,
				access: "key",
			},
		],
	},
];

describe("the REST API documentation in English", () => {
	useLocale("en");

	it("lists each operation with the permission it needs and the callers it accepts", async () => {
		const screen = await render(ApiDocsPage, { data: { groups } } as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "REST API" }))
			.toBeVisible();
		await expect
			.element(
				screen.getByRole("link", { name: "OpenAPI 3.1 document (JSON)" }),
			)
			.toHaveAttribute("href", "/api/v1/openapi.json");
		await expect
			.element(screen.getByRole("heading", { level: 2, name: "protocols" }))
			.toBeVisible();
		await expect
			.element(screen.getByText("GET /api/v1/protocols/{id}/markdown"))
			.toBeVisible();
		await expect
			.element(screen.getByText("an API key or a signed-in session").first())
			.toBeVisible();
		await expect.element(screen.getByText("a signed-in session")).toBeVisible();
		await expect.element(screen.getByText("an API key")).toBeVisible();
		await expect.element(screen.getByText("none").first()).toBeVisible();
		expect(document.title).toBe("REST API · Tingbok");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("explains to webhook receivers how to verify, answer and deduplicate", async () => {
		const screen = await render(ApiDocsPage, { data: { groups: [] } } as never);
		const section = screen.getByRole("region", { name: "Receiving webhooks" });
		await expect
			.element(section.getByRole("heading", { level: 2 }))
			.toHaveTextContent("Receiving webhooks");
		const text = section.element().textContent ?? "";
		expect(text).toContain("Refuse a request whose timestamp differs");
		expect(text).toContain("Answer with a 2xx status within 10 seconds");
		expect(text).toContain("Deduplicate on X-Event-Id");
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("says so when the instance has no operations", async () => {
		const screen = await render(ApiDocsPage, { data: { groups: [] } } as never);
		await expect
			.element(
				screen.getByText("No operations are available on this instance."),
			)
			.toBeVisible();
	});
});

describe("the REST API documentation in German", () => {
	useLocale("de");

	it("is translated", async () => {
		const screen = await render(ApiDocsPage, { data: { groups: [] } } as never);
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "REST-API" }))
			.toBeVisible();
		await expect
			.element(
				screen.getByRole("heading", { level: 2, name: "Webhooks empfangen" }),
			)
			.toBeVisible();
	});
});

describe("an anonymous endpoint", () => {
	useLocale("en");

	it("reads as open to anyone", async () => {
		const screen = await render(ApiDocsPage, {
			data: {
				groups: [
					{
						tag: "meeting-types",
						endpoints: [
							{
								method: "GET",
								path: "/api/v1/x",
								summary: "",
								permission: "core:meeting-type.read",
								access: "anyone",
							},
						],
					},
				],
			},
		} as never);
		await expect.element(screen.getByText("anyone")).toBeVisible();
	});
});
