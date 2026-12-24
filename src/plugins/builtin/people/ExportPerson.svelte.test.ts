import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import WithConfirmations from "../../../../tests/helpers/WithConfirmations.svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { createPeopleFake } from "../../../../tests/helpers/people-fake.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import PeoplePage from "./PeoplePage.svelte";

vi.mock("./i18n.gen.js", async () => {
	const { englishMessages } =
		await import("../../../../tests/helpers/plugin-samples.ts");
	const { default: texts } = await import("./messages/en.json");
	return englishMessages(texts);
});

beforeEach(() =>
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 })),
);
afterEach(() => {
	setContextProvider(() => undefined);
	vi.restoreAllMocks();
});

/** The page with the card of a person, and the files the page saved. */
async function open(name = "Jane Doe", fake = createPeopleFake()) {
	const saved: { name: string; blob: Blob }[] = [];
	let latest: Blob;
	vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
		latest = blob as Blob;
		return "blob:test";
	});
	vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
		this: HTMLAnchorElement,
	) {
		saved.push({ name: this.download, blob: latest });
	});
	const runtime = new ClientRuntime([], fake.call as never);
	const screen = await render(Provide, {
		props: {
			runtime,
			scope: "builtin:people",
			target: WithConfirmations,
			props: { component: PeoplePage },
		},
	});
	await screen.getByRole("button", { name: new RegExp(name) }).click();
	const button = screen.getByRole("button", { name: "Export data" });
	return { fake, screen, saved, button };
}

describe("the export on the person card", () => {
	it("saves the ZIP and asks to look through it", async () => {
		const { fake, screen, saved, button } = await open();
		await button.click();
		await expect
			.element(screen.getByText(/P-1\.zip was downloaded\. Look through it/))
			.toBeVisible();
		expect(fake.named("exportPerson")[0]!.input).toEqual({ personId: "P-1" });
		expect(saved[0]!.name).toBe("P-1.zip");
		expect(saved[0]!.blob.type).toBe("application/zip");
		expect(await saved[0]!.blob.text()).toBe("PK-zip");
		await expect
			.element(screen.getByText(/were removed/))
			.not.toBeInTheDocument();
		await expect.element(button).toBeEnabled();
		await expectNoAxeViolations(screen.container);
	});

	it("says what the export left out", async () => {
		const { fake, screen, button } = await open();
		fake.refuseNext("exportPerson", {
			ok: true,
			value: {
				filename: "P-1.zip",
				zip: "",
				others: 4,
				internal: 7,
				notIncluded: ["Badges", "Keys"],
			},
		});
		await button.click();
		await expect
			.element(screen.getByText(/4 entries about other/))
			.toBeVisible();
		await expect.element(screen.getByText(/7 internal texts/)).toBeVisible();
		await expect.element(screen.getByText(/Badges, Keys/)).toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("says why there is no export", async () => {
		const { fake, screen, saved, button } = await open();
		fake.refuseNext("exportPerson", { ok: false, error: "export-busy" });
		await button.click();
		await expect
			.element(screen.getByRole("alert").getByText(/Another export is running/))
			.toBeVisible();
		fake.failWith(500);
		await button.click();
		await expect
			.element(screen.getByRole("alert").getByText(/could not be exported/))
			.toBeVisible();
		expect(saved).toEqual([]);
	});

	it("is not offered for a forgotten person", async () => {
		const fake = createPeopleFake();
		fake.people[1]!.forgotten = true;
		const { button } = await open("P-2|Forgotten", fake);
		await expect.element(button).not.toBeInTheDocument();
	});

	it("has a target that is large enough for both pointers", async () => {
		const { button } = await open();
		await forEachPointer(async (mode) => {
			await expect
				.poll(() => button.element().getBoundingClientRect().height)
				.toBeGreaterThanOrEqual(mode === "coarse" ? 44 : 24);
		});
	});
});
