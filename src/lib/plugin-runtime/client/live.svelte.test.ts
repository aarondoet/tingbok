import type { LiveSource } from "@tingbok/plugin-sdk/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import Live from "../../../../tests/helpers/plugin-client/Live.svelte";
import Provide from "../../../../tests/helpers/plugin-client/Provide.svelte";
import { ClientRuntime } from "./runtime.ts";

/** The longest wait of `useLive` before it reports a change. */
const SPREAD_MS = 1000;

let hidden = false;
beforeEach(() => {
	hidden = false;
	vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

type Params = { id: string };

/** Renders a component that listens; `source` plays the page's live connection. */
async function show(params: Params | (() => Params | undefined)) {
	const onchange = vi.fn((): unknown => undefined);
	const stop = vi.fn();
	const follow = vi.fn<LiveSource["follow"]>(() => stop);
	const runtime = new ClientRuntime([], undefined, undefined, undefined, {
		follow,
	});
	const screen = await render(Provide, {
		props: { runtime, target: Live, props: { params, onchange } },
	});
	return {
		screen,
		onchange,
		stop,
		follow,
		listener: () => follow.mock.calls.at(-1)![2],
		text: () => screen.container.textContent!.trim(),
	};
}

describe("useLive", () => {
	it("listens with its params and says whether changes arrive", async () => {
		const { follow, listener, text, screen, stop } = await show({ id: "a" });
		expect(follow).toHaveBeenCalledExactlyOnceWith(
			"example:live/item",
			{ id: "a" },
			expect.anything(),
		);
		expect(text()).toBe("not connected");
		listener().connected(true);
		await vi.waitFor(() => expect(text()).toBe("connected"));
		await screen.unmount();
		expect(stop).toHaveBeenCalledOnce();
	});

	it("reports changes that come together once, a little later", async () => {
		const { listener, onchange } = await show({ id: "a" });
		listener().changed();
		listener().changed();
		expect(onchange).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(SPREAD_MS);
		expect(onchange).toHaveBeenCalledOnce();
	});

	it("reports a change again that comes while the page still asks", async () => {
		const { listener, onchange } = await show({ id: "a" });
		const asked = Promise.withResolvers<void>();
		onchange.mockReturnValueOnce(asked.promise);
		listener().changed();
		await vi.advanceTimersByTimeAsync(SPREAD_MS);
		listener().changed();
		await vi.advanceTimersByTimeAsync(SPREAD_MS);
		expect(onchange).toHaveBeenCalledOnce();
		asked.resolve();
		await vi.advanceTimersByTimeAsync(SPREAD_MS);
		expect(onchange).toHaveBeenCalledTimes(2);
	});

	it("waits while nobody looks at the page", async () => {
		const { listener, onchange } = await show({ id: "a" });
		hidden = true;
		listener().changed();
		await vi.advanceTimersByTimeAsync(SPREAD_MS);
		expect(onchange).not.toHaveBeenCalled();
		hidden = false;
		document.dispatchEvent(new Event("visibilitychange"));
		await vi.advanceTimersByTimeAsync(SPREAD_MS);
		expect(onchange).toHaveBeenCalledOnce();
	});

	it("reports nothing after the component is gone", async () => {
		const { listener, onchange, screen } = await show({ id: "a" });
		listener().changed();
		await screen.unmount();
		await vi.advanceTimersByTimeAsync(SPREAD_MS);
		expect(onchange).not.toHaveBeenCalled();
	});

	it("follows its params, and does not listen while there are none", async () => {
		const state = $state<{ id: string | undefined; other: number }>({
			id: undefined,
			other: 0,
		});
		const { follow, listener, stop, text } = await show(() => {
			void state.other;
			return state.id === undefined ? undefined : { id: state.id };
		});
		expect(follow).not.toHaveBeenCalled();
		state.id = "a";
		await vi.waitFor(() => expect(follow).toHaveBeenCalledOnce());
		listener().connected(true);
		await vi.waitFor(() => expect(text()).toBe("connected"));
		// The same params in a new object keep the subscription.
		state.other = 1;
		state.id = "b";
		await vi.waitFor(() => expect(follow).toHaveBeenCalledTimes(2));
		expect(follow.mock.calls[1]![1]).toEqual({ id: "b" });
		expect(stop).toHaveBeenCalledOnce();
		expect(text()).toBe("not connected");
	});

	it("does nothing without a host", async () => {
		const screen = await render(Live, {
			props: { params: { id: "a" }, onchange: vi.fn() },
		});
		expect(screen.container.textContent).toContain("not connected");
	});
});
