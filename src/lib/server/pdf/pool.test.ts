import { describe, expect, it, vi } from "vitest";
import {
	createPdfPool,
	PdfTimeoutError,
	PdfUnavailableError,
	type PdfBrowser,
	type PdfContext,
	withFontCss,
} from "./pool.ts";

const rendered = { html: "<p>x</p>", header: "<i></i>", footer: "<b></b>" };

/** A browser whose pages print when the test says so. */
function fakeBrowser() {
	const contexts: PdfContext[] = [];
	const finish: ((bytes: Uint8Array) => void)[] = [];
	const fail: ((error: Error) => void)[] = [];
	let connected = true;
	const closeContext = vi.fn(async () => {});
	const browser: PdfBrowser = {
		newContext: vi.fn(async () => {
			const context: PdfContext = {
				close: closeContext,
				newPage: async () => ({
					setContent: async () => {},
					pdf: () =>
						new Promise<Uint8Array>((resolve, reject) => {
							finish.push(resolve);
							fail.push(reject);
						}),
				}),
			};
			contexts.push(context);
			return context;
		}),
		close: vi.fn(async () => {}),
		isConnected: () => connected,
	};
	return {
		browser,
		finish,
		fail,
		closeContext,
		disconnect: () => (connected = false),
	};
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("withFontCss", () => {
	it("puts the font CSS first in the head", () => {
		expect(
			withFontCss(
				"<html><head><style>p{}</style></head></html>",
				"@font-face{}",
			),
		).toBe(
			"<html><head>\n<style>@font-face{}</style><style>p{}</style></head></html>",
		);
	});

	it("leaves the page as it is without CSS", () => {
		expect(withFontCss("<html><head></head></html>", "")).toBe(
			"<html><head></head></html>",
		);
	});
});

describe("the PDF pool", () => {
	it("prints the page with the export font's CSS in its head", async () => {
		const setContent = vi.fn(async () => {});
		const browser: PdfBrowser = {
			newContext: async () => ({
				close: async () => {},
				newPage: async () => ({
					setContent,
					pdf: async () => new Uint8Array([7]),
				}),
			}),
			close: async () => {},
			isConnected: () => true,
		};
		const pool = createPdfPool({
			launch: async () => browser,
			size: 1,
			timeoutMs: 1000,
			fontCss: "@font-face{font-family:x}",
		});
		await pool.render({
			html: "<html><head></head><body>x</body></html>",
			header: "",
			footer: "",
		});
		expect(setContent).toHaveBeenCalledWith(
			"<html><head>\n<style>@font-face{font-family:x}</style></head><body>x</body></html>",
			{ waitUntil: "load" },
		);
	});

	it("prints in an isolated context without scripts or network and closes it", async () => {
		const fake = fakeBrowser();
		const pool = createPdfPool({
			launch: async () => fake.browser,
			size: 1,
			timeoutMs: 1000,
		});
		const result = pool.render(rendered);
		await tick();
		fake.finish[0]!(new Uint8Array([1]));
		expect(await result).toEqual(new Uint8Array([1]));
		expect(fake.browser.newContext).toHaveBeenCalledWith({
			javaScriptEnabled: false,
			offline: true,
			serviceWorkers: "block",
		});
		expect(fake.closeContext).toHaveBeenCalledOnce();
	});

	it("prints at most `size` pages at once and serves the others in order", async () => {
		const fake = fakeBrowser();
		const pool = createPdfPool({
			launch: async () => fake.browser,
			size: 2,
			timeoutMs: 1000,
		});
		const done = [1, 2, 3].map((n) => pool.render(rendered).then(() => n));
		await tick();
		expect(fake.finish).toHaveLength(2);
		fake.finish[0]!(new Uint8Array());
		await tick();
		expect(fake.finish).toHaveLength(3);
		fake.finish[1]!(new Uint8Array());
		fake.finish[2]!(new Uint8Array());
		expect(await Promise.all(done)).toEqual([1, 2, 3]);
		expect(fake.browser.newContext).toHaveBeenCalledTimes(3);
	});

	it("starts one browser for all requests and a new one when it died", async () => {
		const first = fakeBrowser();
		const second = fakeBrowser();
		const launch = vi
			.fn<() => Promise<PdfBrowser>>()
			.mockResolvedValueOnce(first.browser)
			.mockResolvedValueOnce(second.browser);
		const pool = createPdfPool({ launch, size: 2, timeoutMs: 1000 });
		const a = pool.render(rendered);
		const b = pool.render(rendered);
		await tick();
		first.finish.forEach((f) => f(new Uint8Array()));
		await Promise.all([a, b]);
		expect(launch).toHaveBeenCalledOnce();
		first.disconnect();
		const c = pool.render(rendered);
		await tick();
		second.finish[0]!(new Uint8Array([9]));
		expect(await c).toEqual(new Uint8Array([9]));
		expect(launch).toHaveBeenCalledTimes(2);
	});

	it("reports a browser that does not start, and tries again next time", async () => {
		const fake = fakeBrowser();
		const launch = vi
			.fn<() => Promise<PdfBrowser>>()
			.mockRejectedValueOnce(new Error("no chromium"))
			.mockResolvedValueOnce(fake.browser);
		const pool = createPdfPool({ launch, size: 1, timeoutMs: 1000 });
		await expect(pool.render(rendered)).rejects.toBeInstanceOf(
			PdfUnavailableError,
		);
		const next = pool.render(rendered);
		await tick();
		fake.finish[0]!(new Uint8Array());
		await next;
	});

	it("abandons a print that hangs, closing its context and freeing the slot", async () => {
		const fake = fakeBrowser();
		const pool = createPdfPool({
			launch: async () => fake.browser,
			size: 1,
			timeoutMs: 20,
		});
		await expect(pool.render(rendered)).rejects.toBeInstanceOf(PdfTimeoutError);
		expect(fake.closeContext).toHaveBeenCalled();
		// The hung print ends when its page is gone; the slot is free again.
		fake.finish[0]!(new Uint8Array());
		await tick();
		const next = pool.render(rendered);
		await tick();
		fake.finish[1]!(new Uint8Array([2]));
		expect(await next).toEqual(new Uint8Array([2]));
	});

	it("ignores the failure of a print that was abandoned", async () => {
		const fake = fakeBrowser();
		const pool = createPdfPool({
			launch: async () => fake.browser,
			size: 1,
			timeoutMs: 10,
		});
		await expect(pool.render(rendered)).rejects.toBeInstanceOf(PdfTimeoutError);
		fake.fail[0]!(new Error("page closed"));
		await tick();
	});

	it("reports a print that fails", async () => {
		const fake = fakeBrowser();
		const pool = createPdfPool({
			launch: async () => fake.browser,
			size: 1,
			timeoutMs: 1000,
		});
		const result = pool.render(rendered);
		await tick();
		fake.fail[0]!(new Error("crashed"));
		await expect(result).rejects.toThrow("crashed");
	});

	it("times out a request that waits for a slot and then does not print it", async () => {
		const fake = fakeBrowser();
		const pool = createPdfPool({
			launch: async () => fake.browser,
			size: 1,
			timeoutMs: 30,
		});
		const first = pool.render(rendered);
		await tick();
		await new Promise((r) => setTimeout(r, 10));
		const second = pool.render(rendered);
		await expect(first).rejects.toBeInstanceOf(PdfTimeoutError);
		await expect(second).rejects.toBeInstanceOf(PdfTimeoutError);
		fake.finish[0]!(new Uint8Array());
		await tick();
		expect(fake.browser.newContext).toHaveBeenCalledTimes(1);
	});

	it("closes the browser and refuses later requests", async () => {
		const fake = fakeBrowser();
		const pool = createPdfPool({
			launch: async () => fake.browser,
			size: 1,
			timeoutMs: 1000,
		});
		const first = pool.render(rendered);
		await tick();
		fake.finish[0]!(new Uint8Array());
		await first;
		await pool.close();
		expect(fake.browser.close).toHaveBeenCalledOnce();
		await expect(pool.render(rendered)).rejects.toBeInstanceOf(
			PdfUnavailableError,
		);
		await pool.close();
	});

	it("lets a request that waited for a failed start try again", async () => {
		const fake = fakeBrowser();
		let reject: (error: Error) => void = () => {};
		const launch = vi
			.fn<() => Promise<PdfBrowser>>()
			.mockImplementationOnce(() => new Promise((_, fail) => (reject = fail)))
			.mockResolvedValueOnce(fake.browser);
		const pool = createPdfPool({ launch, size: 2, timeoutMs: 1000 });
		const first = pool.render(rendered).catch((error: unknown) => error);
		await tick();
		const second = pool.render(rendered);
		await tick();
		reject(new Error("no chromium"));
		expect(await first).toBeInstanceOf(PdfUnavailableError);
		await tick();
		fake.finish[0]!(new Uint8Array([3]));
		expect(await second).toEqual(new Uint8Array([3]));
	});

	it("closes while the browser is still starting, even when it fails", async () => {
		const pool = createPdfPool({
			launch: () =>
				new Promise((_, reject) =>
					setTimeout(() => reject(new Error("no chromium")), 10),
				),
			size: 1,
			timeoutMs: 1000,
		});
		const result = pool.render(rendered).catch((error: unknown) => error);
		await tick();
		await pool.close();
		expect(await result).toBeInstanceOf(PdfUnavailableError);
	});

	it("does not fail when a context cannot be closed", async () => {
		const fake = fakeBrowser();
		fake.closeContext.mockRejectedValue(new Error("already gone"));
		const pool = createPdfPool({
			launch: async () => fake.browser,
			size: 1,
			timeoutMs: 1000,
		});
		const result = pool.render(rendered);
		await tick();
		fake.finish[0]!(new Uint8Array([4]));
		expect(await result).toEqual(new Uint8Array([4]));
		const hung = createPdfPool({
			launch: async () => fake.browser,
			size: 1,
			timeoutMs: 10,
		});
		await expect(hung.render(rendered)).rejects.toBeInstanceOf(PdfTimeoutError);
	});

	it("closes a pool that never started its browser", async () => {
		await createPdfPool({
			launch: async () => fakeBrowser().browser,
			size: 1,
			timeoutMs: 10,
		}).close();
	});
});
