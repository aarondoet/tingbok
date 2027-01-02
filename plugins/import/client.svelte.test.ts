import type { PluginId } from "@tingbok/plugin-sdk";
import { setContextProvider } from "@tingbok/plugin-sdk/i18n";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { type Locator, userEvent } from "vitest/browser";
import { expectNoAxeViolations } from "../../tests/helpers/axe.ts";
import Provide from "../../tests/helpers/plugin-client/Provide.svelte";
import { forEachPointer } from "../../tests/helpers/pointer.ts";
import { writeZip } from "../../tests/helpers/zip-browser.ts";
import PickerStub from "../../tests/helpers/PickerStub.svelte";
import client from "./client.ts";
import ImportPage from "./ImportPage.svelte";
import { problemText, skippedText } from "./labels.ts";
import Preview from "./Preview.svelte";
import { loaded } from "../../tests/helpers/plugin-client/lazy.ts";

vi.mock("@tingbok/plugin-sdk/client", async (original) =>
	(await import("../../tests/helpers/plugin-client/lazy.ts")).recordingLazy(
		original,
	),
);

const ID = "tingbok:import" as PluginId;

beforeEach(() => {
	setContextProvider(() => ({ locale: "en", sources: [0], epoch: 0 }));
});
afterEach(() => {
	vi.unstubAllGlobals();
	setContextProvider(() => undefined);
});

const uuid = (n: number) =>
	`0198c000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const TYPES = [
	{ id: "t-1", name: "Board meeting", shortName: "BM" },
	{ id: "t-2", name: "Council", shortName: "CO" },
];
const exported = (n: number, text: string, over: object = {}) => ({
	"manifest.json": JSON.stringify({
		format: "tingbok-protocol",
		formatVersion: 1,
		protocol: {
			id: uuid(n),
			slug: `bm-${n}`,
			type: { id: "elsewhere", name: "Board", shortName: "bm" },
			date: `2026-01-0${n}`,
		},
		texts: [{ version: "internal", path: "p.md" }],
		attachments: [],
		...over,
	}),
	"p.md": text,
});
const within = (at: string, files: Record<string, string>) =>
	Object.fromEntries(
		Object.entries(files).map(([path, content]) => [at + path, content]),
	);
const PEOPLE = [
	{ id: "P-1", data: { handle: "ada", displayName: "Ada Adler" } },
	{ id: "P-2", data: { displayName: "Ben Brandt" } },
];
const instance = () => ({
	"manifest.json": JSON.stringify({
		format: "tingbok-instance",
		formatVersion: 1,
		datasets: [{ key: "builtin:people/people", path: "people.jsonl" }],
	}),
	"people.jsonl": PEOPLE.map((person) => JSON.stringify(person)).join("\n"),
	...within(
		"protocols/1/",
		exported(1, '---\nattendees: ["P-1","P-2","P-3","P-4"]\n---\nOne'),
	),
	...within("protocols/2/", exported(2, '---\nattendees: ["P-1"]\n---\nTwo')),
});
const zipOf = async (files: Record<string, string>, name = "export.zip") =>
	new File([await writeZip(files)], name, { type: "application/zip" });

type Answers = Record<string, (input: never) => unknown>;

/** Opens the page with a server that has two meeting types and takes everything. */
async function open(answers: Answers = {}, { picker = true } = {}) {
	const calls: { action: string; input: Record<string, unknown> }[] = [];
	const all: Answers = {
		compare: () => ({ types: TYPES, known: [], people: [] }),
		begin: () => ({ batchId: uuid(99) }),
		create: ({ key }: { key: string }) => ({ path: `/protocols/${key}` }),
		write: () => ({ leftOut: [] }),
		finish: () => ({}),
		...answers,
	};
	const access = {
		get: (id: string) =>
			picker && id === "builtin:people"
				? { PersonPicker: PickerStub }
				: undefined,
		version: () => undefined,
		satisfies: () => true,
	};
	const runtime = {
		slots: () => [],
		access: () => access,
		callAction: async (
			_plugin: string,
			action: string,
			input: Record<string, unknown>,
		) => {
			calls.push({ action, input });
			return all[action]!(input as never);
		},
	};
	const screen = await render(Provide, {
		props: { runtime: runtime as never, scope: ID, target: ImportPage },
	});
	return {
		screen,
		inputsOf: (action: string) =>
			calls.filter((call) => call.action === action).map(({ input }) => input),
	};
}
type Screen = Awaited<ReturnType<typeof open>>["screen"];

const choose = (screen: Screen, ...files: File[]) =>
	userEvent.upload(screen.getByLabelText("Files (.zip or .md)"), files);
/** Waits until the element's text matches: the browser layer's own matcher compares whole strings only. */
const shows = (locator: Locator, text: RegExp, timeout = 1000) =>
	expect.poll(() => locator.element().textContent, { timeout }).toMatch(text);
const status = (screen: Screen, text: string) =>
	expect.element(screen.getByRole("status").getByText(text)).toBeVisible();
const start = (screen: Screen, count: number) =>
	screen
		.getByRole("button", {
			name: count === 1 ? "Import one protocol" : `Import ${count} protocols`,
		})
		.click();

it("adds its page, and a link for those who may use it", async () => {
	const ui = { route: vi.fn(), navItem: vi.fn() };
	client.setup({ ui, availability: (name: string) => name } as never);
	expect(await loaded(ui.route.mock.calls)).toEqual([
		["/", ImportPage, { title: expect.any(Function) }],
	]);
	expect(ui.navItem).toHaveBeenCalledWith(
		expect.objectContaining({ href: "/x/tingbok/import", when: "use" }),
	);
});

it("has a text for every code", () => {
	for (const reason of [
		"newer",
		"damaged",
		"too-long",
		"front-matter",
		"second-instance",
	] as const) {
		expect(problemText(reason)).not.toBe("");
	}
	expect(skippedText("missing", "a.pdf")).toBe(
		"a.pdf is missing in the files.",
	);
	expect(skippedText("refused", "a.exe")).toContain("a.exe was refused");
});

describe("choosing files", () => {
	it("shows what is in them, for every pointer", async () => {
		const { screen, inputsOf } = await open({
			compare: () => ({
				types: TYPES,
				known: [
					{
						key: `protocol:${uuid(2)}`,
						path: "/protocols/bm-2",
						as: "imported",
					},
				],
				people: [{ personId: "P-70", handle: "ada", name: "Ada A." }],
			}),
		});
		await choose(
			screen,
			await zipOf(instance()),
			new File(["no archive"], "broken.zip"),
		);
		await status(screen, "Found 2 protocols.");
		expect(inputsOf("compare")).toEqual([
			{
				keys: [`protocol:${uuid(1)}`, `protocol:${uuid(2)}`],
				handles: ["ada"],
			},
		]);
		await expect
			.element(screen.getByText("broken.zip", { exact: true }))
			.toBeVisible();
		await screen.getByText("One protocol is here already").click();
		await expect
			.element(screen.getByRole("link", { name: "bm-2" }))
			.toHaveAttribute("href", "/protocols/bm-2");
		await shows(
			screen.getByRole("row", { name: /bm-1/ }),
			/January 1, 2026\s*Board\s*0/,
		);
		await forEachPointer(() => expectNoAxeViolations(screen.container));
	});

	it("names a file that cannot be read in each of two ZIPs", async () => {
		const { screen } = await open();
		const newer = exported(1, "One", { formatVersion: 99 });
		await choose(
			screen,
			await zipOf(newer, "one.zip"),
			await zipOf(newer, "two.zip"),
		);
		await expect
			.poll(
				() =>
					screen.getByText("manifest.json", { exact: true }).elements().length,
			)
			.toBe(2);
	});

	it("says when there is nothing in them, and takes another choice", async () => {
		const { screen } = await open();
		await choose(screen, new File(["x"], "picture.png"));
		await status(
			screen,
			"There are no protocols and no Markdown files in what you chose.",
		);
		expect(screen.getByRole("table").elements()).toHaveLength(0);
		await choose(screen, new File(["x"], "2026-01-05.md"));
		await status(screen, "Found one protocol.");
	});

	it("takes a folder, and nothing when the dialog is cancelled", async () => {
		const { screen, inputsOf } = await open();
		const input = screen
			.getByLabelText("Or a folder with such files")
			.element() as HTMLInputElement;
		input.dispatchEvent(new Event("change", { bubbles: true }));
		await expect.element(screen.getByRole("status")).toBeEmptyDOMElement();
		const files = new DataTransfer();
		files.items.add(new File(["x"], "2026-01-05.md"));
		input.files = files.files;
		input.dispatchEvent(new Event("change", { bubbles: true }));
		await status(screen, "Found one protocol.");
		expect(inputsOf("compare")).toHaveLength(1);
	});

	it("says when the server does not answer, or when there is too much", async () => {
		const { screen } = await open({
			compare: () => Promise.reject(new Error("offline")),
		});
		await choose(screen, new File(["x"], "a.md"));
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The files could not be checked. Try again.");
		await choose(
			screen,
			...Array.from({ length: 2001 }, (_, n) => new File([`${n}`], `${n}.md`)),
		);
		// Only reading the files tells which of them are protocols, and that takes a slow machine some seconds.
		await shows(
			screen.getByRole("alert"),
			/an import takes at most 2,000/,
			10_000,
		);
	});
});

describe("deciding", () => {
	it("sends the types, dates and people somebody chose", async () => {
		const { screen, inputsOf } = await open({
			compare: () => ({
				types: TYPES,
				known: [{ key: `protocol:${uuid(2)}`, path: "/x", as: "unfinished" }],
				people: [{ personId: "P-70", handle: "ada", name: "Ada A." }],
			}),
		});
		await choose(screen, await zipOf(instance()), new File(["x"], "loose.md"));
		await shows(screen.getByRole("row", { name: /bm-2/ }), /Begun earlier/);
		const button = screen.getByRole("button", { name: "Import 3 protocols" });
		await expect.element(button).toBeDisabled();
		await expect
			.element(screen.getByText(/Choose a meeting type and a date/))
			.toBeVisible();

		// The short name matches; minutes from elsewhere name no type.
		await expect
			.element(screen.getByLabelText("Protocols of “Board” go to"))
			.toHaveValue("t-1");
		await screen
			.getByLabelText("Markdown files go to")
			.selectOptions("Council");
		await screen.getByRole("textbox", { name: "loose.md" }).fill("02/03/2026");
		await userEvent.tab();

		await expect
			.element(screen.getByLabelText("Ada Adler, in 2 protocols"))
			.toHaveValue("match");
		await expect
			.element(screen.getByLabelText("Ben Brandt, in one protocol"))
			.toHaveValue("guest");
		const third = screen.getByLabelText("P-3, in one protocol");
		await expect.element(third).toHaveValue("leave");
		await third.selectOptions("Somebody else …");
		await screen.getByRole("button", { name: "Pick Cleo" }).click();
		// Nobody was picked for this one.
		await screen
			.getByLabelText("P-4, in one protocol")
			.selectOptions("Somebody else …");

		expect(screen.getByText(/become active/).elements()).toHaveLength(0);
		await screen.getByRole("radio", { name: "Draft" }).click();
		await expect.element(screen.getByText(/become active/)).toBeVisible();
		await expectNoAxeViolations(screen.container);
		await button.click();
		await status(screen, "3 of 3 imported.");

		expect(inputsOf("begin")).toEqual([
			{
				keys: [
					`protocol:${uuid(1)}`,
					`protocol:${uuid(2)}`,
					expect.stringMatching(/^file:/),
				],
				people: [
					{ source: "P-1", is: { personId: "P-70" } },
					{ source: "P-2", is: { guest: "Ben Brandt" } },
					{ source: "P-3", is: { personId: "P-33" } },
				],
			},
		]);
		expect(
			inputsOf("create").map(({ typeId, date, text }) => [typeId, date, text]),
		).toEqual([
			["t-1", "2026-01-01", expect.stringContaining("One")],
			["t-1", "2026-01-02", expect.stringContaining("Two")],
			["t-2", "2026-02-03", "x"],
		]);
		expect(inputsOf("finish").map(({ to }) => to)).toEqual([
			"draft",
			"draft",
			"draft",
		]);
	});

	it("asks for the people and types of the selected protocols only", async () => {
		const { screen, inputsOf } = await open({}, { picker: false });
		await choose(screen, await zipOf(instance()));
		await screen.getByRole("checkbox", { name: "Import bm-1" }).click();
		await expect
			.element(screen.getByLabelText("Ada Adler, in one protocol"))
			.toBeVisible();
		expect(
			screen.getByRole("option", { name: "Somebody else …" }).elements(),
		).toHaveLength(0);
		expect(screen.getByLabelText(/Ben Brandt/).elements()).toHaveLength(0);
		await screen.getByRole("checkbox", { name: "Import bm-2" }).click();
		await expect
			.element(screen.getByRole("button", { name: "Import 0 protocols" }))
			.toBeDisabled();
		await screen.getByRole("checkbox", { name: "Import bm-2" }).click();
		await start(screen, 1);
		await status(screen, "1 of 1 imported.");
		expect(inputsOf("create").map(({ key }) => key)).toEqual([
			`protocol:${uuid(2)}`,
		]);
	});

	it("keeps the people of files that come from this instance", async () => {
		const { screen, inputsOf } = await open({
			compare: () => ({
				types: [{ id: "elsewhere", name: "Board", shortName: "B" }],
				known: [],
				people: [],
			}),
		});
		await choose(screen, await zipOf(instance()));
		await status(screen, "Found 2 protocols.");
		expect(
			screen.getByRole("heading", { name: "People" }).elements(),
		).toHaveLength(0);
		await start(screen, 2);
		await status(screen, "2 of 2 imported.");
		expect(inputsOf("begin")[0]!.people).toContainEqual({
			source: "P-3",
			is: { personId: "P-3" },
		});
	});

	it("keeps what was chosen when a meeting type gets another name", async () => {
		const show = (name: string) => ({
			target: Preview,
			props: {
				source: {
					protocols: [
						{
							key: `file:${"0".repeat(64)}`,
							name: "a.md",
							date: "2026-01-05",
							text: "x",
							attachments: [],
							missing: [],
							people: [],
						},
					],
					people: new Map(),
					problems: [],
				},
				types: [{ ...TYPES[0]!, name }],
				known: [],
				people: [],
				onstart: vi.fn(),
			},
		});
		const screen = await render(Provide, { props: show("Board") });
		const types = screen.getByLabelText("Markdown files go to");
		await types.selectOptions("Board");
		await screen.rerender({ props: show("Executive board") } as never);
		await expect.element(types).toHaveValue("t-1");
		await expect
			.element(screen.getByRole("option", { name: "Executive board" }))
			.toBeInTheDocument();
	});

	it("says when no meeting type can be chosen", async () => {
		const { screen } = await open({
			compare: () => ({ types: [], known: [], people: [] }),
		});
		await choose(screen, new File(["x"], "2026-01-05.md"));
		await expect
			.element(screen.getByText(/There is no meeting type yet/))
			.toBeVisible();
	});
});

describe("importing", () => {
	const leaving = () => {
		const event = new Event("beforeunload", { cancelable: true });
		window.dispatchEvent(event);
		return event.defaultPrevented;
	};

	it("shows how far it is, keeps the page open, and lists what is missing", async () => {
		let release = () => {};
		const { screen } = await open({
			write: async ({ key }: { key: string }) => {
				if (key.endsWith("1")) {
					await new Promise<void>((resolve) => {
						release = resolve;
					});
				}
				return { leftOut: ["P-2", "P-9"] };
			},
		});
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response("", { status: 413 })),
		);
		expect(leaving()).toBe(false);
		const attachments = [
			{ name: "big.pdf", access: "public", mime: "a/b", path: "big.pdf" },
		];
		await choose(
			screen,
			await zipOf({
				...instance(),
				...within("protocols/1/", exported(1, "One", { attachments })),
				"protocols/1/big.pdf": "PDF",
			}),
		);
		await start(screen, 2);
		await status(screen, "0 of 2 imported. Keep this page open.");
		// The button that was pressed is gone, so the focus moves to the result.
		expect(document.activeElement?.textContent).toBe("Result");
		expect(leaving()).toBe(true);
		release();
		await status(screen, "2 of 2 imported.");
		expect(leaving()).toBe(false);
		await expect
			.element(screen.getByText("big.pdf is too large for this instance."))
			.toBeVisible();
		await expect
			.element(
				screen
					.getByText("Not in the attendance list: Ben Brandt and P-9")
					.first(),
			)
			.toBeVisible();
		await forEachPointer(() => expectNoAxeViolations(screen.container));

		await screen.getByRole("button", { name: "Import more" }).click();
		await expect
			.element(screen.getByLabelText("Files (.zip or .md)"))
			.toBeEnabled();
	});

	it("tries the failed ones again, and only those", async () => {
		let broken = true;
		const { screen, inputsOf } = await open({
			create: ({ key }: { key: string }) => {
				if (broken && key.endsWith("2")) {
					throw Object.assign(new Error(), {
						body: { code: "action-refused", message: "No more this year" },
					});
				}
				return { path: "/protocols/x" };
			},
		});
		await choose(screen, await zipOf(instance()));
		await start(screen, 2);
		await status(screen, "1 of 2 imported.");
		await expect.element(screen.getByText("No more this year")).toBeVisible();
		broken = false;
		await screen
			.getByRole("button", { name: "Try the failed ones again" })
			.click();
		await status(screen, "2 of 2 imported.");
		expect(inputsOf("create").map(({ key }) => key)).toEqual(
			[1, 2, 2].map((n) => `protocol:${uuid(n)}`),
		);
		expect(screen.getByText("No more this year").elements()).toHaveLength(0);
	});

	it("says when it cannot begin, and can be tried again", async () => {
		let offline = true;
		const { screen } = await open({
			begin: () => {
				if (offline) throw new Error("offline");
				return { batchId: uuid(99) };
			},
		});
		await choose(screen, await zipOf(exported(1, "One")));
		await start(screen, 1);
		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent("The import could not begin. Try again.");
		offline = false;
		await screen
			.getByRole("button", { name: "Try the failed ones again" })
			.click();
		await status(screen, "1 of 1 imported.");
		expect(screen.getByRole("alert").elements()).toHaveLength(0);
	});
});
