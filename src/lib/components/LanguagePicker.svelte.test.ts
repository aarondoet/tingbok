import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../../tests/helpers/axe.ts";
import { forEachPointer } from "../../../tests/helpers/pointer.ts";
import { setContextProvider } from "#lib/i18n/runtime.ts";
import LanguagePicker from "./LanguagePicker.svelte";
import Example from "./LanguagePicker.example.svelte";

const languages = [
	{ locale: "de", label: "Deutsch 100 %" },
	{ locale: "en", label: "English (Englisch) 100 %" },
];

beforeEach(() =>
	setContextProvider(() => ({ locale: "de", sources: [0], epoch: 0 })),
);
afterEach(() => setContextProvider(() => undefined));

describe("LanguagePicker", () => {
	it("is a labelled form post listing the languages with the current one selected", async () => {
		const screen = await render(LanguagePicker, { languages, current: "de" });
		const select = screen.getByLabelText("Sprache");
		await expect.element(select).toHaveValue("de");
		await expect
			.element(screen.getByRole("option", { name: "English (Englisch) 100 %" }))
			.toBeInTheDocument();
		const form = screen.container.querySelector("form")!;
		expect(form.method).toBe("post");
		expect(form.getAttribute("action")).toMatch(/remote/);
		await expect
			.element(screen.getByRole("button", { name: "Sprache ändern" }))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("renders without languages", async () => {
		const screen = await render(LanguagePicker, {
			languages: [],
			current: "de",
		});
		await expect.element(screen.getByLabelText("Sprache")).toBeInTheDocument();
	});

	it("follows a changed current language", async () => {
		const screen = await render(LanguagePicker, { languages, current: "de" });
		await screen.rerender({ languages, current: "en" });
		await expect.element(screen.getByLabelText("Sprache")).toHaveValue("en");
	});

	it("marks a stored language that is no longer available", async () => {
		const screen = await render(LanguagePicker, {
			languages: [
				{ locale: "ja", label: "ja (no longer available)", disabled: true },
				...languages,
			],
			current: "ja",
		});
		const unavailable = screen.getByRole("option", {
			name: "ja (no longer available)",
		});
		await expect.element(unavailable).toHaveAttribute("disabled");
		await expect.element(screen.getByLabelText("Sprache")).toHaveValue("ja");
	});

	it("renders an option without a value as an empty value (Svelte's fallback)", async () => {
		const broken = [{ locale: undefined as unknown as string, label: "?" }];
		const screen = await render(LanguagePicker, {
			languages: broken,
			current: "de",
		});
		await expect
			.element(screen.getByRole("option", { name: "?" }))
			.toHaveValue("");
	});

	it("renders its gallery example", async () => {
		const screen = await render(Example);
		await expect
			.element(screen.getByRole("option", { name: "français (French) 40 %" }))
			.toBeInTheDocument();
		await expectNoAxeViolations(screen.container);
	});

	it("reaches the target size of each pointer", async () => {
		const screen = await render(LanguagePicker, { languages, current: "de" });
		const controls = [
			screen.getByLabelText("Sprache").element(),
			screen.getByRole("button").element(),
		];
		await forEachPointer(async (mode) => {
			for (const control of controls)
				expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(
					mode === "coarse" ? 44 : 24,
				);
		});
	});
});
