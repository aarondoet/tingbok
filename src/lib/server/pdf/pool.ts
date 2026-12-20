/*
 * The Chromium pool of one instance (SPEC 10.5): one browser, started on the first export, and at most
 * `size` pages printing at the same time. Further requests wait in order. The deadline of a request
 * covers the wait and the printing; a request that runs out of time is abandoned and its page closed.
 *
 * The pool holds a resource of this process, not state that affects what a request returns, so
 * instances need no coordination. A browser that dies is replaced by the next request.
 */
import type { RenderedExport } from "./render.ts";

/** The part of a browser page the pool uses. */
export interface PdfPage {
	setContent(html: string, options: { waitUntil: "load" }): Promise<void>;
	pdf(options: {
		format: "A4";
		preferCSSPageSize: boolean;
		printBackground: boolean;
		displayHeaderFooter: boolean;
		headerTemplate: string;
		footerTemplate: string;
	}): Promise<Uint8Array>;
}

/** An isolated browser context: nothing is shared between two exports. */
export interface PdfContext {
	newPage(): Promise<PdfPage>;
	close(): Promise<void>;
}

/** The part of a browser the pool uses. */
export interface PdfBrowser {
	newContext(options: {
		javaScriptEnabled: boolean;
		offline: boolean;
		serviceWorkers: "block";
	}): Promise<PdfContext>;
	close(): Promise<void>;
	isConnected(): boolean;
}

export type PdfPoolOptions = {
	launch: () => Promise<PdfBrowser>;
	/** The most pages printing at the same time. */
	size: number;
	timeoutMs: number;
	/** The CSS that defines the export font, put in the head of every page (see `fonts.ts`). */
	fontCss?: string;
};

/** The page with the export font's CSS in its head. Without CSS the page is returned as it is. */
export function withFontCss(html: string, css: string): string {
	if (css === "") return html;
	return html.replace("<head>", `<head>\n<style>${css}</style>`);
}

/** The export did not finish in time. */
export class PdfTimeoutError extends Error {
	override name = "PdfTimeoutError";
	constructor() {
		super("The PDF was not finished in time");
	}
}

/** The pool was closed, or the browser could not print. */
export class PdfUnavailableError extends Error {
	override name = "PdfUnavailableError";
}

export interface PdfPool {
	render(rendered: RenderedExport): Promise<Uint8Array>;
	/** Closes the browser; later renders fail with `PdfUnavailableError`. */
	close(): Promise<void>;
}

export function createPdfPool(options: PdfPoolOptions): PdfPool {
	let browser: Promise<PdfBrowser> | undefined;
	let closed = false;
	let active = 0;
	const waiting: (() => void)[] = [];

	const acquire = (): Promise<void> => {
		if (active < options.size) {
			active += 1;
			return Promise.resolve();
		}
		return new Promise((resolve) => waiting.push(resolve));
	};
	const release = (): void => {
		const next = waiting.shift();
		if (next) next();
		else active -= 1;
	};

	const browserOf = async (): Promise<PdfBrowser> => {
		if (closed) throw new PdfUnavailableError("The PDF pool is closed");
		if (browser !== undefined) {
			const current = await browser.catch(() => undefined);
			if (current?.isConnected()) return current;
		}
		const launching = options.launch();
		browser = launching;
		try {
			return await launching;
		} catch (error) {
			browser = undefined;
			throw new PdfUnavailableError("Chromium could not be started", {
				cause: error,
			});
		}
	};

	const print = async (
		rendered: RenderedExport,
		opened: (context: PdfContext) => void,
	): Promise<Uint8Array> => {
		const context = await (
			await browserOf()
		).newContext({
			javaScriptEnabled: false,
			offline: true,
			serviceWorkers: "block",
		});
		opened(context);
		try {
			const page = await context.newPage();
			await page.setContent(withFontCss(rendered.html, options.fontCss ?? ""), {
				waitUntil: "load",
			});
			return await page.pdf({
				format: "A4",
				preferCSSPageSize: true,
				printBackground: true,
				displayHeaderFooter: true,
				headerTemplate: rendered.header,
				footerTemplate: rendered.footer,
			});
		} finally {
			await context.close().catch(() => undefined);
		}
	};

	return {
		render(rendered) {
			return new Promise<Uint8Array>((resolve, reject) => {
				let settled = false;
				let context: PdfContext | undefined;
				const timer = setTimeout(() => {
					settled = true;
					reject(new PdfTimeoutError());
					// Closing the context ends a print that hangs, which frees its slot.
					void context?.close().catch(() => undefined);
				}, options.timeoutMs);
				void acquire().then(async () => {
					try {
						// A request that timed out while waiting does not print.
						if (settled) return;
						const bytes = await print(rendered, (opened) => {
							context = opened;
						});
						if (!settled) resolve(bytes);
					} catch (error) {
						if (!settled) reject(error);
					} finally {
						clearTimeout(timer);
						settled = true;
						release();
					}
				});
			});
		},
		async close() {
			closed = true;
			const current = browser;
			browser = undefined;
			if (current) await (await current.catch(() => undefined))?.close();
		},
	};
}
