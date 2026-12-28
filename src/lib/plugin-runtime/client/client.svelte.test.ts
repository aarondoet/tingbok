import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { flushSync } from "svelte";
import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolations } from "../../../../tests/helpers/axe.ts";
import Actions from "../../../../tests/helpers/plugin-client/Actions.svelte";
import Access from "../../../../tests/helpers/plugin-client/Access.svelte";
import Consumer from "../../../../tests/helpers/plugin-client/Consumer.svelte";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import Text from "../../../../tests/helpers/plugin-client/Text.svelte";
import Wrap from "../../../../tests/helpers/plugin-client/Wrap.svelte";
import { Replaceable, Slot } from "@tingbok/plugin-sdk/client";
import { ClientRuntime, type LoadedClientPlugin } from "./runtime.ts";

function plugin(
	id: string,
	version: string,
	setup?: Parameters<typeof defineClient>[0],
	dependencies?: PluginManifest["dependencies"],
): LoadedClientPlugin {
	return {
		id: id as LoadedClientPlugin["id"],
		version,
		manifest: { id, version, dependencies } as unknown as PluginManifest,
		entry: setup ? defineClient(setup) : undefined,
	};
}

const texts = (container: HTMLElement) =>
	[...container.querySelectorAll("[data-text]")].map((el) => el.textContent);

describe("Slot", () => {
	it("renders the entries of a slot in their order, each in its plugin's scope", async () => {
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.slot("nav.main", Text, { order: 2 });
				ctx.ui.slot("nav.main", Text, { order: 0 });
			}),
			plugin("builtin:two", "1.0.0", (ctx) => {
				ctx.ui.slot("nav.main", Wrap, { order: 1 });
			}),
		]);
		const screen = await render(Provide, {
			props: {
				runtime,
				target: Slot,
				props: { name: "nav.main", props: { text: "x" } },
			},
		});
		// Text renders a span and Wrap a paragraph: the order of the children shows the slot order.
		expect(
			[...screen.container.children].map((element) => element.tagName),
		).toEqual(["SPAN", "P", "SPAN"]);
		await expectNoAxeViolations(screen.container);
	});

	it("renders an entry only while its when condition holds", async () => {
		const shown = false;
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) => {
				ctx.ui.slot("public.header", Text, { when: () => shown, order: 0 });
			}),
		]);
		const screen = await render(Provide, {
			props: {
				runtime,
				target: Slot,
				props: { name: "public.header", props: { text: "banner" } },
			},
		});
		expect(texts(screen.container)).toEqual([]);
	});

	it("renders nothing for a slot without entries or without a client runtime", async () => {
		const runtime = new ClientRuntime([]);
		const empty = await render(Provide, {
			props: { runtime, target: Slot, props: { name: "nav.main" } },
		});
		expect(texts(empty.container)).toEqual([]);
		const bare = await render(Slot, { props: { name: "nav.main" } });
		expect(texts(bare.container)).toEqual([]);
	});

	it("does not render the contribution of a plugin that is not enabled", async () => {
		// The disabled plugin is simply not among the runtime's plugins.
		const runtime = new ClientRuntime([
			plugin("builtin:kept", "1.0.0", (ctx) => {
				ctx.ui.slot("nav.main", Text, { order: 0 });
			}),
		]);
		const screen = await render(Provide, {
			props: {
				runtime,
				target: Slot,
				props: { name: "nav.main", props: { text: "kept" } },
			},
		});
		expect(texts(screen.container)).toEqual(["kept"]);
	});

	it("renders a slot entry with the plugin's declared range for usePlugin", async () => {
		const runtime = new ClientRuntime([
			plugin("builtin:calendar", "1.3.4", () => ({ Picker: Text }) as never),
			plugin(
				"builtin:todos",
				"1.0.0",
				(ctx) => {
					ctx.ui.slot("nav.main", Consumer as never, { order: 0 });
				},
				{ required: { "builtin:calendar": "^2.0.0" } },
			),
		]);
		const screen = await render(Provide, {
			props: {
				runtime,
				target: Slot,
				props: {
					name: "nav.main",
					props: { id: "builtin:calendar", text: "day" },
				},
			},
		});
		// The consumer declares ^2.0.0, which 1.3.4 does not satisfy: the fallback renders. The
		// version itself is still reported, because usePluginVersion ignores the ranges.
		expect(screen.container.querySelector("[data-fallback]")).not.toBeNull();
		expect(
			screen.container
				.querySelector("[data-version]")
				?.getAttribute("data-version"),
		).toBe("1.3.4");
	});
});

describe("Replaceable", () => {
	it("renders the host component without overrides or without a client runtime", async () => {
		const runtime = new ClientRuntime([]);
		const plain = await render(Provide, {
			props: {
				runtime,
				target: Replaceable,
				props: {
					key: "ProtocolHeader",
					component: Text,
					props: { text: "host" },
				},
			},
		});
		expect(texts(plain.container)).toEqual(["host"]);
		const bare = await render(Provide, {
			props: {
				target: Replaceable,
				props: {
					key: "ProtocolHeader",
					component: Text,
					props: { text: "host" },
				},
			},
		});
		expect(texts(bare.container)).toEqual(["host"]);
	});

	it("renders an override with the component it replaces as Original", async () => {
		const runtime = new ClientRuntime([
			plugin("builtin:todos", "1.0.0", (ctx) => {
				ctx.ui.override("ProtocolHeader", Wrap);
			}),
		]);
		const screen = await render(Provide, {
			props: {
				runtime,
				target: Replaceable,
				props: {
					key: "ProtocolHeader",
					component: Text,
					props: { text: "row" },
				},
			},
		});
		expect(
			screen.container.querySelector("p.wrap [data-text]")?.textContent,
		).toBe("row");
	});

	it("chains several overrides, the last one outermost", async () => {
		const runtime = new ClientRuntime([
			plugin("builtin:one", "1.0.0", (ctx) =>
				ctx.ui.override("ProtocolHeader", Wrap),
			),
			plugin("builtin:two", "1.0.0", (ctx) =>
				ctx.ui.override("ProtocolHeader", Wrap),
			),
		]);
		const screen = await render(Provide, {
			props: {
				runtime,
				target: Replaceable,
				props: {
					key: "ProtocolHeader",
					component: Text,
					props: { text: "deep" },
				},
			},
		});
		expect(screen.container.querySelectorAll("p.wrap")).toHaveLength(2);
		expect(texts(screen.container)).toEqual(["deep"]);
	});
});

describe("usePlugin and usePluginVersion", () => {
	const runtime = () =>
		new ClientRuntime([
			plugin("builtin:calendar", "1.3.4", () => ({ Picker: Text }) as never),
			plugin("builtin:todos", "1.0.0", () => undefined, {
				required: { "builtin:calendar": "^1.0.0" },
			}),
		]);

	it("returns the exports of a plugin in range, with the version", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtime(),
				target: Consumer,
				scope: "builtin:todos",
				props: { id: "builtin:calendar", text: "day" },
			},
		});
		expect(screen.container.querySelector("[data-text]")?.textContent).toBe(
			"day",
		);
		expect(
			screen.container
				.querySelector("[data-version]")
				?.getAttribute("data-version"),
		).toBe("1.3.4");
	});

	it("returns undefined for a version outside the explicit range", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtime(),
				target: Consumer,
				props: { id: "builtin:calendar", options: { version: "^2.0.0" } },
			},
		});
		expect(screen.container.querySelector("[data-fallback]")).not.toBeNull();
	});

	it("returns the exports with version true, whatever the declared range", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtime(),
				target: Consumer,
				scope: "builtin:todos",
				props: {
					id: "builtin:calendar",
					options: { version: true },
					text: "any",
				},
			},
		});
		expect(screen.container.querySelector("[data-text]")?.textContent).toBe(
			"any",
		);
	});

	it("returns undefined for an absent plugin, and no version", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtime(),
				target: Consumer,
				props: { id: "builtin:absent" },
			},
		});
		expect(screen.container.querySelector("[data-fallback]")).not.toBeNull();
		expect(
			screen.container
				.querySelector("[data-version]")
				?.getAttribute("data-version"),
		).toBe("none");
	});

	it("is absent outside a host", async () => {
		const screen = await render(Consumer, {
			props: { id: "builtin:calendar" },
		});
		expect(screen.container.querySelector("[data-fallback]")).not.toBeNull();
		expect(
			screen.container
				.querySelector("[data-version]")
				?.getAttribute("data-version"),
		).toBe("none");
	});
});

describe("usePluginAccess", () => {
	const runtime = () =>
		new ClientRuntime([
			plugin("builtin:calendar", "1.3.4", () => ({ Picker: Text }) as never),
			plugin("builtin:todos", "1.0.0", () => undefined, {
				required: { "builtin:calendar": "^1.0.0" },
			}),
		]);

	it("reads the exports and the version later, from derived values, after the component has initialised", async () => {
		const screen = await render(Provide, {
			props: {
				runtime: runtime(),
				target: Access,
				scope: "builtin:todos",
				props: { id: "builtin:calendar", text: "later" },
			},
		});
		expect(screen.container.querySelector("[data-text]")?.textContent).toBe(
			"later",
		);
		const paragraph = screen.container.querySelector("p");
		expect(paragraph?.getAttribute("data-version")).toBe("1.3.4");
		expect(paragraph?.getAttribute("data-compatible")).toBe("true");
	});

	it("is absent outside a host: no exports, no version, no range", async () => {
		const screen = await render(Provide, {
			props: { target: Access, props: { id: "builtin:calendar" } },
		});
		expect(screen.container.querySelector("[data-fallback]")).not.toBeNull();
		const paragraph = screen.container.querySelector("p");
		expect(paragraph?.getAttribute("data-version")).toBe("none");
		expect(paragraph?.getAttribute("data-compatible")).toBe("false");
	});
});

describe("usePluginActions", () => {
	it("calls the action through the runtime's caller and shows the answer", async () => {
		const calls: unknown[] = [];
		const runtime = new ClientRuntime([], async (plugin, name, input) => {
			calls.push([plugin, name, input]);
			return [{ groupId: "g" }];
		});
		const screen = await render(Provide, {
			props: { runtime, target: Actions },
		});
		await expect
			.element(screen.container.querySelector<HTMLElement>("[data-answer]")!)
			.toHaveTextContent('[{"groupId":"g"}]');
		expect(calls).toEqual([
			["builtin:people", "listGroups", { includeArchived: true }],
		]);
	});

	it("rejects without a host that can call actions", async () => {
		const screen = await render(Provide, {
			props: { runtime: new ClientRuntime([]), target: Actions },
		});
		await expect
			.element(screen.container.querySelector<HTMLElement>("[data-answer]")!)
			.toHaveTextContent("failed: No host runs this component");
	});

	it("rejects outside any runtime", async () => {
		const screen = await render(Actions);
		await expect
			.element(screen.container.querySelector<HTMLElement>("[data-answer]")!)
			.toHaveTextContent("failed: No host runs this component");
	});
});

describe("the calls of actions", () => {
	it("do not make an effect run again, although the host counts the open calls", async () => {
		let open = $state(0);
		const runtime = new ClientRuntime([], async () => {
			open += 1;
		});
		let runs = 0;
		const stop = $effect.root(() => {
			$effect(() => {
				runs += 1;
				void runtime.callAction!("builtin:one" as never, "read", {});
			});
		});
		flushSync();
		expect(open).toBe(1);
		expect(runs).toBe(1);
		stop();
	});
});
