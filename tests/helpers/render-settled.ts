import { expect } from "vitest";
import { render } from "vitest-browser-svelte";

/**
 * Renders a component that loads parts on demand (`lazy`) and waits for them. Svelte shows such a component
 * only when all its parts are there, so the first element in the container says that they are.
 */
export const renderSettled = (async (...args: Parameters<typeof render>) => {
	const screen = await render(...args);
	await expect
		.poll(() => screen.container.childElementCount)
		.toBeGreaterThan(0);
	return screen;
}) as typeof render;
