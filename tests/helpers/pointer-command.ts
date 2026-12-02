import type { CDPSession, Page } from "playwright";
import type { BrowserCommand } from "vitest/node";

export type PointerMode = "fine" | "coarse";

/**
 * Server side of the `setPointer` browser command: emulates a mouse (`fine`) or a touch screen
 * (`coarse`). Touch emulation switches the media queries `pointer`, `any-pointer`, `hover` and
 * `any-hover`, which Tailwind's `pointer-coarse:` variant is built on, also inside the test iframe.
 * (`Emulation.setEmulatedMedia` does not support these features.) Chromium only, through CDP.
 */
export const setPointer: BrowserCommand<[mode: PointerMode]> = async (
	{ page },
	mode,
) => {
	const session = await sessionFor(page);
	await session.send("Emulation.setTouchEmulationEnabled", {
		enabled: mode === "coarse",
		maxTouchPoints: mode === "coarse" ? 5 : undefined,
	});
};

// Emulation lasts only as long as its CDP session, so the session is kept per page.
const sessions = new WeakMap<Page, Promise<CDPSession>>();

function sessionFor(page: Page): Promise<CDPSession> {
	let session = sessions.get(page);
	if (!session) {
		session = page.context().newCDPSession(page);
		sessions.set(page, session);
	}
	return session;
}
