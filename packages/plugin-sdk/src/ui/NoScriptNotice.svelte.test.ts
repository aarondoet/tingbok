import { expect, it } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import NoScriptNotice from "./NoScriptNotice.svelte";

useLocale("en");

// The notice itself is server-rendered (see examples.test.ts and the no-js e2e test): in the
// browser, Svelte leaves `<noscript>` empty.
it("shows nothing while JavaScript runs", async () => {
	const screen = await render(NoScriptNotice, { href: "#read-only" });
	const noscript = screen.container.querySelector("noscript");
	expect(noscript).not.toBeNull();
	expect(noscript!.innerHTML).toBe("");
	expect(screen.getByText("This page needs JavaScript").query()).toBeNull();
	await expectNoAxeViolationsInBothThemes(screen.container);
});
