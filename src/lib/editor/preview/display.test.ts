import { describe, expect, it, vi } from "vitest";
import { referenceLink, type SyntaxContribution } from "@tingbok/plugin-sdk";
import { parse } from "#lib/syntax/parse.ts";
import { createSyntaxRegistry } from "#lib/syntax/registry.ts";
import { displayOf, type DisplayContext } from "./display.ts";
import { htmlOfNodes, previewBlocks } from "./render.ts";

const reader: DisplayContext = { locale: "en", timeZone: "UTC", inApp: true };

/** The HTML a reader sees for a text, with one plugin's syntax. */
function shown(
	text: string,
	contribution: SyntaxContribution = {},
	context: Partial<DisplayContext> = {},
	report?: Parameters<typeof displayOf>[2],
): string {
	const registry = createSyntaxRegistry([
		{ pluginId: "test:items", contribution },
	]);
	const display = displayOf(registry, { ...reader, ...context }, report);
	return previewBlocks(text, registry.parseOptions, display)
		.map((block) => (block.kind === "html" ? htmlOfNodes(block.nodes) : ""))
		.join("\n");
}

const identity = (
	resolve: NonNullable<SyntaxContribution["identity"]>["resolve"],
): SyntaxContribution => ({
	identity: { namespace: "X", assign: async () => undefined, resolve },
});

describe("references", () => {
	it("shows what the owner of the namespace answers, wherever the reference stands", () => {
		const resolve = vi.fn((id: string) => referenceLink(id, `/x/test/${id}`));
		const html = shown("- see **[[X-1]]**\n\n[[Y-1]]", identity(resolve));
		expect(html).toContain('<strong><a href="/x/test/X-1">X-1</a></strong>');
		expect(html).toContain("<span>[[Y-1]]</span>");
		expect(resolve.mock.calls).toEqual([
			["X-1", { locale: "en", timeZone: "UTC" }],
		]);
	});

	it("leaves a reference as written without an answer, or when the plugin fails", () => {
		const report = vi.fn();
		const failure = new Error("boom");
		expect(
			shown(
				"[[X-1]]",
				identity(() => undefined),
			),
		).toContain("[[X-1]]");
		const failing = identity(() => {
			throw failure;
		});
		expect(shown("[[X-1]]", failing, {}, report)).toContain("[[X-1]]");
		expect(report.mock.calls).toEqual([["test:items", failure]]);
	});

	it("shows only the text of a link into the app to readers outside it", () => {
		const both = identity((id) => ({
			type: "emphasis",
			access: "public",
			children: [
				referenceLink(id, `/x/test/${id}`),
				referenceLink("site", "https://example.org/"),
				referenceLink("host", "//example.org/"),
				{ type: "link", access: "public", url: "/empty" },
			],
		}));
		expect(shown("[[X-1]]", both, { inApp: false })).toBe(
			'<p><em>X-1<a href="https://example.org/">site</a><a href="//example.org/">host</a></em></p>',
		);
	});

	it("sanitises what the plugin answers", () => {
		const unsafe = identity(() => referenceLink("x", "javascript:alert(1)"));
		expect(shown("[[X-1]]", unsafe)).toBe("<p><a>x</a></p>");
	});

	it("does not ask a plugin that only attaches to the namespace", () => {
		const resolve = vi.fn();
		const registry = createSyntaxRegistry([
			{ pluginId: "test:owner", contribution: identity(undefined) },
			{
				pluginId: "test:attached",
				contribution: {
					identity: {
						namespace: "X",
						assign: async () => undefined,
						attach: { namespace: "X", at: { frontmatter: "people" } },
						resolve,
					},
				},
			},
		]);
		displayOf(registry, reader)(parse("[[X-1]]"));
		expect(resolve).not.toHaveBeenCalled();
	});
});

describe("task statuses", () => {
	const deferred: SyntaxContribution = {
		checkboxStates: [
			{
				char: ">",
				status: "deferred",
				label: ((_: unknown, { locale }: { locale: string }) =>
					locale === "de" ? "Verschoben" : "Deferred") as never,
				icon: "star",
			},
			{ char: "~", status: "maybe", label: (() => "Maybe") as never },
		],
	};
	const mark = (label: string, icon?: string) =>
		`<span class="task-status"${icon ? ` data-icon="${icon}"` : ""}>${label}</span>`;

	it.each([
		["[ ]", "Open", "square"],
		["[/]", "In progress", "square-half"],
		["[?]", "Waiting", "clock"],
		["[x]", "Done", "square-check"],
		["[-]", "Closed", "square-x"],
		["[>]", "Deferred", "star"],
		["[~]", "Maybe", undefined],
	])("starts a task line %s with its status", (box, label, icon) => {
		expect(shown(`- ${box} Call Max`, deferred)).toContain(
			`<li>${mark(label, icon)} Call Max</li>`,
		);
	});

	it("uses the reader's language", () => {
		const german = { locale: "de" };
		expect(shown("- [x] A", {}, german)).toContain(
			mark("Erledigt", "square-check"),
		);
		expect(shown("- [>] A", deferred, german)).toContain(
			mark("Verschoben", "star"),
		);
	});

	it("names a status that no running plugin knows", () => {
		expect(shown("- A {status=parked}")).toContain(`${mark("parked")} A`);
	});

	it("marks a task whose line starts with something else than text", () => {
		const html = shown("- ## Title {status=waiting}\n- plain");
		expect(html).not.toContain("plain</span>");
		expect(html).toContain("<li>plain</li>");
		const tree = parse("- [ ] A");
		const [item] = (tree.children[0] as { children: { children: unknown[] }[] })
			.children;
		item!.children = [];
		const shownTree = displayOf(createSyntaxRegistry([]), reader)(tree);
		expect(JSON.stringify(shownTree)).toContain('"value":"Open"');
	});

	it("does not let a text claim the class or icon of a status", () => {
		expect(shown('<span class="task-status" data-icon="star">x</span>')).toBe(
			"<p>x</p>",
		);
	});
});

describe("transforms", () => {
	it("show in the text, and leave the parsed tree alone", () => {
		const contribution: SyntaxContribution = {
			transforms: [
				(tree) => {
					tree.children[0]!.children = [
						{ type: "text", access: "public", value: "changed" },
					];
				},
			],
		};
		expect(shown("One", contribution)).toBe("<p>changed</p>");
		const tree = parse("- [ ] [[X-1]]");
		const before = JSON.stringify(tree);
		displayOf(
			createSyntaxRegistry([{ pluginId: "test:items", contribution }]),
			reader,
		)(tree);
		expect(JSON.stringify(tree)).toBe(before);
	});
});
