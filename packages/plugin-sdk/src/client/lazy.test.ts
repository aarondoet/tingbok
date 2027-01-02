import { render } from "svelte/server";
import { expect, it } from "vitest";
import LazyInput from "../../../../tests/helpers/plugin-client/LazyInput.svelte";
import { lazy } from "./lazy.ts";

it("renders on the server with the component's markup", async () => {
	const Input = lazy(async () => ({ default: LazyInput }));
	const { body } = await render(Input, { props: { label: "Name" } });
	expect(body).toContain("<label>Name<input");
});

it("tries again after a load that failed", async () => {
	let attempts = 0;
	const Input = lazy(async () => {
		if (++attempts === 1) throw new Error("offline");
		return { default: LazyInput };
	});
	const body = async () =>
		(await render(Input, { props: { label: "Name" } })).body;
	await expect(body()).rejects.toThrow("offline");
	expect(await body()).toContain("Name");
});
