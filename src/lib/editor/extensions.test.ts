import { Plugin } from "@tiptap/pm/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	EditorExtension,
	VisualEditorContext,
	VisualEditorExtension,
} from "@tingbok/plugin-sdk";
import {
	addEach,
	type Loaded,
	loadSourceExtensions,
	loadVisualExtensions,
	logFailure,
} from "./extensions.ts";

const context: VisualEditorContext = {
	protocolId: "p-1",
	locale: "en",
	timeZone: "UTC",
	isReadOnly: () => false,
	actions: () => ({}) as never,
	announce: () => {},
	setField: () => {},
};

/** The entries of plugins `acme:0`, `acme:1`, … */
const entries = (...extensions: EditorExtension[]) =>
	extensions.map((extension, index) => ({
		plugin: `acme:${index}` as const,
		extension,
	}));

const visual = (value: VisualEditorExtension): EditorExtension => ({
	visual: async () => ({ default: () => value }),
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("loading the extensions of plugins", () => {
	it("loads the part of the editor that opens, with its context, in the order of the plugins", async () => {
		const report = vi.fn();
		const setup = vi.fn(() => ({ nodeViews: {} }));
		const source = vi.fn();
		const loaded = await loadVisualExtensions(
			entries(
				{
					visual: () =>
						new Promise((resolve) =>
							setTimeout(() => resolve({ default: setup }), 5),
						),
					source,
				},
				{ source },
				visual({ plugins: [] }),
			),
			context,
			report,
		);
		expect(loaded).toEqual([
			{ plugin: "acme:0", value: { nodeViews: {} } },
			{ plugin: "acme:2", value: { plugins: [] } },
		]);
		expect(setup).toHaveBeenCalledWith(context);
		expect(source).not.toHaveBeenCalled();
		expect(report).not.toHaveBeenCalled();
	});

	it("leaves out and reports a part that cannot be loaded or set up", async () => {
		const report = vi.fn();
		const missing = new Error("no such module");
		const broken = new Error("broken");
		const loaded = await loadSourceExtensions(
			entries(
				{ source: () => Promise.reject(missing) },
				{
					source: async () => ({
						default: () => {
							throw broken;
						},
					}),
				},
				{ visual: vi.fn() },
				{ source: async () => ({ default: () => [] }) },
			),
			context,
			report,
		);
		expect(loaded).toEqual([{ plugin: "acme:3", value: [] }]);
		expect(report.mock.calls).toEqual([
			["acme:0", missing],
			["acme:1", broken],
		]);
	});

	it("refuses plugins that could make the visual document differ from the text", async () => {
		const report = vi.fn();
		const good = new Plugin({});
		const loaded = await loadVisualExtensions(
			entries(
				visual({ plugins: [good] }),
				visual({ plugins: [{ spec: {} } as never] }),
				visual({ plugins: [new Plugin({ appendTransaction: () => null })] }),
				visual({ plugins: [new Plugin({ filterTransaction: () => true })] }),
			),
			context,
			report,
		);
		expect(loaded).toEqual([{ plugin: "acme:0", value: { plugins: [good] } }]);
		expect(
			report.mock.calls.map(([plugin, error]) => [plugin, error.message]),
		).toEqual([
			["acme:1", expect.stringContaining("must be ProseMirror plugins")],
			["acme:2", expect.stringContaining("appendTransaction")],
			["acme:3", expect.stringContaining("filterTransaction")],
		]);
	});
});

describe("adding the extensions to an editor", () => {
	it("goes back to the ones that work when one does not, and goes on with the next", () => {
		const report = vi.fn();
		const broken = new RangeError("no");
		let inUse: string[] = [];
		const loaded: Loaded<string>[] = ["a", "bad", "c"].map((value) => ({
			plugin: `acme:${value}`,
			value,
		}));
		addEach(
			loaded,
			(used) => {
				inUse = used.map(({ value }) => value);
				if (inUse.includes("bad")) throw broken;
			},
			report,
		);
		expect(inUse).toEqual(["a", "c"]);
		expect(report.mock.calls).toEqual([["acme:bad", broken]]);
	});

	it("names the plugin in the console", () => {
		const log = vi.spyOn(console, "error").mockImplementation(() => {});
		const error = new Error("no");
		logFailure("acme:a", error);
		expect(log).toHaveBeenCalledWith(
			"The editor extension of acme:a is left out:",
			error,
		);
	});
});
