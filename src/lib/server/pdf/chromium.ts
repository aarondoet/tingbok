/** Starts the Chromium of an instance through playwright-core (the pool's `launch`). */
import { chromium } from "playwright-core";
import type { PdfConfig } from "../config.ts";
import type { PdfBrowser } from "./pool.ts";

/** `--no-sandbox` only when the configuration says so (the container image); never otherwise. */
export function chromiumArgs(config: Pick<PdfConfig, "noSandbox">): string[] {
	return config.noSandbox ? ["--no-sandbox"] : [];
}

export function launchChromium(
	config: Pick<PdfConfig, "chromiumPath" | "noSandbox">,
): Promise<PdfBrowser> {
	return chromium.launch({
		headless: true,
		executablePath: config.chromiumPath,
		args: chromiumArgs(config),
	});
}
