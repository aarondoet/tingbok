import { expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import LazyForm from "../../../../tests/helpers/plugin-client/LazyForm.svelte";
import LazyInput from "../../../../tests/helpers/plugin-client/LazyInput.svelte";
import { lazy } from "./index.ts";

it("loads a component once, when it is first rendered, and hands it its props and bindings", async () => {
	const load = vi.fn(async () => ({ default: LazyInput }));
	const Input = lazy(load);
	expect(load).not.toHaveBeenCalled();

	const screen = await render(LazyForm, { props: { Input, label: "Name" } });
	const input = screen.getByLabelText("Name");
	await expect.element(input).toHaveValue("first");
	await input.fill("second");
	await expect.element(screen.getByText("second")).toBeInTheDocument();

	await screen.rerender({ Input, label: "Title" });
	await expect.element(screen.getByLabelText("Title")).toHaveValue("second");

	await render(LazyForm, { props: { Input, label: "Again" } });
	await expect.element(screen.getByLabelText("Again")).toBeInTheDocument();
	expect(load).toHaveBeenCalledOnce();
});
