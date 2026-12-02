import { commands } from "vitest/browser";
import type { PointerMode } from "./pointer-command.ts";

declare module "vitest/browser" {
	interface BrowserCommands {
		setPointer: (mode: PointerMode) => Promise<void>;
	}
}

/** Emulates a mouse (`fine`) or a touch screen (`coarse`) in component tests. */
export function setPointer(mode: PointerMode): Promise<void> {
	return commands.setPointer(mode);
}

/** Runs `fn` once per pointer mode, so a component is checked with mouse and touch sizing. */
export async function forEachPointer(
	fn: (mode: PointerMode) => Promise<void>,
): Promise<void> {
	for (const mode of ["fine", "coarse"] as const) {
		await setPointer(mode);
		await fn(mode);
	}
	await setPointer("fine");
}
