/*
 * Server rendering of the runtime's components: the server runs the same registrations, so every
 * component renders (and its `when` and override paths run) without a browser.
 */
import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import Text from "../../../../tests/helpers/plugin-client/Text.svelte";
import Wrap from "../../../../tests/helpers/plugin-client/Wrap.svelte";
import surface from "../../../../tests/fixtures/plugins/example-surface/manifest.ts";
import Notes from "../../../../tests/fixtures/plugins/example-surface/Notes.svelte";
import PluginPage from "./PluginPage.svelte";
import { PluginScope, Replaceable, Slot } from "@tingbok/plugin-sdk/client";
import { ClientRuntime, type LoadedClientPlugin } from "./runtime.ts";

vi.mock("../../../../tests/fixtures/plugins/example-surface/i18n.gen.js", () =>
	sampleMessages("plugin_example_surface_", [
		"title",
		"description",
		"permission_use",
		"marker",
		"starred",
	]),
);

const plugin = (
	id: string,
	setup: Parameters<typeof defineClient>[0],
): LoadedClientPlugin => ({
	id: id as LoadedClientPlugin["id"],
	version: "1.0.0",
	manifest: { id, version: "1.0.0" } as unknown as PluginManifest,
	entry: defineClient(setup),
});

describe("server rendering of the runtime components", () => {
	it("renders the children of a plugin scope", () => {
		const children = createRawSnippet(() => ({
			render: () => "<b>inside</b>",
		}));
		const { body } = render(PluginScope, {
			props: { plugin: "builtin:todos", children },
		});
		expect(body).toContain("<b>inside</b>");
	});

	it("renders the slot entries whose condition holds, and nothing without a runtime", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:one", (ctx) => {
				ctx.ui.slot("nav.main", Text, { order: 1 });
				ctx.ui.slot("nav.main", Text, { when: () => false });
				ctx.ui.slot("nav.main", Text, { when: () => true });
			}),
		]);
		const slotProps = { name: "nav.main", props: { text: "entry" } };
		const { body } = render(Provide, {
			props: { runtime, target: Slot, props: slotProps },
		});
		expect(body.match(/data-text/g)).toHaveLength(2);
		expect(render(Slot, { props: { name: "nav.main" } }).body).not.toContain(
			"data-text",
		);
	});

	it("renders an override around the host component, and the host component without one", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:one", (ctx) => ctx.ui.override("ProtocolHeader", Wrap)),
		]);
		const overridden = render(Provide, {
			props: {
				runtime,
				target: Replaceable,
				props: {
					key: "ProtocolHeader",
					component: Text,
					props: { text: "row" },
				},
			},
		}).body;
		expect(overridden).toContain('<p class="wrap">');
		expect(overridden).toContain("row");
		const host = render(Provide, {
			props: {
				target: Replaceable,
				props: {
					key: "ProtocolHeader",
					component: Text,
					props: { text: "host" },
				},
			},
		}).body;
		expect(host).toContain("host");
		expect(host).not.toContain("wrap");
	});

	it("renders the page the segments match, in the plugin's scope", () => {
		const runtime = new ClientRuntime([
			plugin("builtin:todos", (ctx) => ctx.ui.route("/list", Text)),
		]);
		const found = render(Provide, {
			props: {
				runtime,
				target: PluginPage,
				props: { segments: ["builtin", "todos", "list"] },
			},
		}).body;
		expect(found).toContain("data-text");
		const missing = render(Provide, {
			props: {
				runtime,
				target: PluginPage,
				props: { segments: ["builtin", "todos", "gone"] },
			},
		}).body;
		expect(missing).not.toContain("data-text");
		expect(render(PluginPage, { props: { segments: [] } }).body).not.toContain(
			"data-text",
		);
	});

	it("renders a page of a plugin with what another plugin adds to it and replaces", () => {
		const owner = {
			...plugin("example:surface", (ctx) => ctx.ui.route("/", Notes)),
			manifest: surface,
		};
		const segments = ["example", "surface"];
		const pageOf = (plugins: LoadedClientPlugin[]) =>
			render(Provide, {
				props: {
					runtime: new ClientRuntime(plugins),
					target: PluginPage,
					props: { segments },
				},
			}).body;
		expect(pageOf([owner])).not.toContain("data-text");
		const body = pageOf([
			owner,
			plugin("acme:notes", (ctx) => {
				ctx.ui.slot("example:surface/note.actions", Text);
				ctx.ui.override("example:surface/Note", Wrap);
			}),
		]);
		expect(body.match(/data-text/g)).toHaveLength(1);
	});
});
