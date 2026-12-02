import { afterEach, beforeEach } from "vitest";
import { setContextProvider } from "#lib/i18n/runtime.ts";

/**
 * Component tests: messages (including the SDK components' own, `virtual:i18n/m/*`) resolve in
 * `locale` for every test of the file. Call it at the top level of the test file.
 */
export function useLocale(locale = "en"): void {
	beforeEach(() =>
		setContextProvider(() => ({ locale, sources: [0], epoch: 0 })),
	);
	afterEach(() => setContextProvider(() => undefined));
}
