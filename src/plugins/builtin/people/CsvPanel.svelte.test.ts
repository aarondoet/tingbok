import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import "../../../app.css";
import { setContextProvider } from "../../../lib/i18n/runtime.ts";
import { ClientRuntime } from "../../../lib/plugin-runtime/client/runtime.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import { createPeopleFake } from "../../../../tests/helpers/people-fake.ts";
import { forEachPointer } from "../../../../tests/helpers/pointer.ts";
import { MAX_CSV_BYTES } from "./csv-decode.ts";
import CsvPanel from "./CsvPanel.svelte";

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

async function open(file: "people" | "memberships" = "people") {
	const fake = createPeopleFake();
	const onimported = vi.fn();
	const screen = await render(Provide, {
		props: {
			runtime: new ClientRuntime([], fake.call as never),
			scope: "builtin:people",
			target: CsvPanel,
			props: { file, onimported },
		},
	});
	const input = screen.getByLabelText("Choose a CSV file to check");
	const choose = (text: BlobPart, name = "list.csv") =>
		userEvent.upload(input, new File([text], name, { type: "text/csv" }));
	return { fake, screen, input, choose, onimported };
}

const report = (rows: object[], extra: object = {}) => ({
	ok: true,
	value: { rows, ignoredColumns: [], newGroups: [], ...extra },
});

describe("CsvPanel", () => {
	it("checks a file, imports it as a second step and reloads the page", async () => {
		const { fake, screen, choose, onimported } = await open();
		await choose("name,email\nIda,\nJon,");
		await expect.element(screen.getByText("Preview of list.csv")).toBeVisible();
		await expect
			.element(
				screen.getByText("New: 2. Changed: 0. Skipped: 0. With errors: 0."),
			)
			.toBeVisible();
		await expect
			.element(screen.getByRole("rowheader", { name: "Ida" }))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
		expect(fake.named("importCsv")).toHaveLength(0);

		await screen.getByRole("button", { name: "Import" }).click();
		await expect
			.element(screen.getByText("Imported from list.csv"))
			.toBeVisible();
		expect(fake.named("importCsv")).toEqual([
			{
				name: "importCsv",
				input: { file: "people", text: "name,email\nIda,\nJon," },
			},
		]);
		expect(onimported).toHaveBeenCalledOnce();
		await expect
			.element(screen.getByRole("button", { name: "Import" }))
			.not.toBeInTheDocument();
	});

	it("shows errors first, hides rows without a change and names columns and groups", async () => {
		const { fake, screen, choose } = await open("memberships");
		fake.refuseNext(
			"previewCsv",
			report(
				[
					{ row: 2, status: "create", label: "Ida", group: "board" },
					{ row: 3, status: "update", label: "Jon", changed: ["role"] },
					{ row: 4, status: "skipped", label: "Same", reason: "unchanged" },
					{ row: 5, status: "skipped", label: "Old", reason: "archived" },
					{ row: 6, status: "error", label: "Bad", reason: "person-unknown" },
				],
				{ ignoredColumns: ["shoe"], newGroups: ["board", "audit"] },
			),
		);
		await choose("x");
		await expect
			.element(
				screen.getByText("New: 1. Changed: 1. Skipped: 2. With errors: 1."),
			)
			.toBeVisible();
		expect(
			screen
				.getByRole("rowheader")
				.elements()
				.map((cell) => cell.textContent.trim()),
		).toEqual(["Bad", "Ida", "Jon", "Old"]);
		await expect
			.element(screen.getByRole("cell", { name: "@board" }))
			.toBeVisible();
		await expect.element(screen.getByText("Changes: role")).toBeVisible();
		await expect
			.element(screen.getByText("Ignored columns: shoe"))
			.toBeVisible();
		await expect
			.element(screen.getByText("New groups: @board, @audit"))
			.toBeVisible();
		await expect
			.element(screen.getByText(/Rows with errors are left out/))
			.toBeVisible();
		await expectNoAxeViolations(screen.container);
	});

	it("offers no import when nothing would change, and discards a preview", async () => {
		const { fake, screen, choose } = await open();
		fake.refuseNext(
			"previewCsv",
			report([{ row: 2, status: "skipped", label: "A", reason: "unchanged" }]),
		);
		await choose("x");
		await expect
			.element(screen.getByText("There is nothing to import."))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Import" }))
			.toBeDisabled();
		await expect.element(screen.getByRole("table")).not.toBeInTheDocument();
		await screen.getByRole("button", { name: "Discard" }).click();
		await expect
			.element(screen.getByText("Preview of list.csv"))
			.not.toBeInTheDocument();
	});

	it("limits the rows of the table", async () => {
		const { screen, choose } = await open();
		await choose(`name\n${"x\n".repeat(203)}`);
		await expect
			.element(screen.getByText("More rows that are not shown: 3"))
			.toBeVisible();
		expect(screen.getByRole("rowheader").elements()).toHaveLength(200);
	});

	it("says why a file cannot be read, and takes the same file again", async () => {
		const { fake, screen, choose, input } = await open();
		fake.refuseNext("previewCsv", { ok: false, error: "malformed", row: 9 });
		await choose('name\n"x');
		await expect
			.element(
				screen
					.getByRole("alert")
					.getByText("The quotation marks from row 9 on do not match."),
			)
			.toBeVisible();
		await expect.element(input).toHaveValue("");
		await choose("name\nIda");
		await expect.element(screen.getByText("Preview of list.csv")).toBeVisible();
		await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
	});

	it("refuses a file that is too large without sending it", async () => {
		const { fake, screen, choose } = await open();
		await choose("x".repeat(MAX_CSV_BYTES + 1));
		await expect
			.element(
				screen.getByRole("alert").getByText(/The file is larger than 256 KB/),
			)
			.toBeVisible();
		expect(fake.calls).toEqual([]);
	});

	it("keeps the preview when no file is chosen", async () => {
		const { fake, screen, choose, input } = await open();
		await choose("name\nIda");
		await expect.element(screen.getByText("Preview of list.csv")).toBeVisible();
		input.element().dispatchEvent(new Event("change", { bubbles: true }));
		await expect.element(screen.getByText("Preview of list.csv")).toBeVisible();
		expect(fake.named("previewCsv")).toHaveLength(1);
	});

	it("reports a refused import and a failing server", async () => {
		const { fake, screen, choose, onimported } = await open();
		await choose("name\nIda");
		fake.refuseNext("importCsv", { ok: false, error: "conflict" });
		await screen.getByRole("button", { name: "Import" }).click();
		await expect
			.element(screen.getByRole("alert").getByText(/nothing was imported/))
			.toBeVisible();
		expect(onimported).not.toHaveBeenCalled();
		fake.failWith(500);
		await choose("name\nIda");
		await expect
			.element(
				screen.getByRole("alert").getByText("The file could not be processed."),
			)
			.toBeVisible();
		await screen.getByRole("button", { name: "Export people" }).click();
		await expect
			.element(
				screen.getByRole("alert").getByText("The file could not be processed."),
			)
			.toBeVisible();
	});

	it("downloads the export", async () => {
		const clicked = vi
			.spyOn(HTMLAnchorElement.prototype, "click")
			.mockImplementation(() => undefined);
		const blobs: Blob[] = [];
		vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
			blobs.push(blob as Blob);
			return "blob:test";
		});
		const { fake, screen } = await open("memberships");
		await screen.getByRole("button", { name: "Export memberships" }).click();
		await expect.poll(() => clicked.mock.instances).toHaveLength(1);
		expect(
			(clicked.mock.instances[0] as unknown as HTMLAnchorElement).download,
		).toBe("memberships.csv");
		expect(blobs[0]!.type).toBe("text/csv;charset=utf-8");
		expect(fake.named("exportCsv")[0]!.input).toEqual({ file: "memberships" });
	});

	it("has targets that are large enough for both pointers", async () => {
		const { screen, input } = await open();
		await forEachPointer(async (mode) => {
			const least = mode === "coarse" ? 44 : 24;
			for (const target of [
				input,
				screen.getByRole("button", { name: "Export people" }),
			]) {
				await expect
					.poll(() => target.element().getBoundingClientRect().height)
					.toBeGreaterThanOrEqual(least);
			}
			await expectNoAxeViolations(screen.container);
		});
	});
});
