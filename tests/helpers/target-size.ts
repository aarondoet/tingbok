import { type CDPSession, expect, type Page } from "@playwright/test";
import type { PointerMode } from "./pointer-command.ts";

/** The smallest target of each pointer, in CSS pixels. */
export const MIN_TARGET: Record<PointerMode, number> = { fine: 24, coarse: 44 };

/**
 * Fails on every visible interactive element that is smaller than the minimum target size of the pointer:
 * 24×24 CSS px with a mouse, 44×44 with touch (the page must emulate it, see `emulatePointer`). Three things
 * are not findings:
 * - a link inside a sentence, as in WCAG 2.5.8: an inline link with text beside it, also when an inline
 *   element such as `<strong>` wraps it;
 * - with touch, an element that declares a size of its own through a `pointer-coarse:` class, as long as it
 *   keeps the 24×24 of the compact layout;
 * - a control whose label or wrapping label is large enough, because the label is part of its target.
 */
export async function expectTargetSizes(
	page: Page,
	mode: PointerMode,
): Promise<void> {
	expect(
		await page.evaluate(undersized, [MIN_TARGET[mode], MIN_TARGET.fine]),
		`targets below ${MIN_TARGET[mode]}×${MIN_TARGET[mode]} px (${mode} pointer)`,
	).toEqual([]);
}

// The emulation lasts as long as its session, so each page keeps one.
const sessions = new WeakMap<Page, Promise<CDPSession>>();

/** Emulates touch (`coarse`) or a mouse (`fine`) in a Chromium page, as the component tests do. */
export async function emulatePointer(
	page: Page,
	mode: PointerMode,
): Promise<void> {
	let session = sessions.get(page);
	if (!session) {
		session = page.context().newCDPSession(page);
		sessions.set(page, session);
	}
	await (
		await session
	).send("Emulation.setTouchEmulationEnabled", {
		enabled: mode === "coarse",
		maxTouchPoints: mode === "coarse" ? 5 : undefined,
	});
}

/** Runs in the page: describes each interactive element below `min`. */
function undersized([min, compact]: number[]): string[] {
	const INTERACTIVE = [
		"a[href]",
		"button",
		"input:not([type=hidden])",
		"select",
		"textarea",
		"summary",
		"[contenteditable=true]",
		...[
			"button",
			"checkbox",
			"combobox",
			"link",
			"menuitem",
			"option",
			"radio",
			"switch",
			"tab",
		].map((role) => `[role=${role}]`),
	].join(",");
	const OWN_TOUCH_SIZE = /(?:^|\s)pointer-coarse:(?:size|h|w|min-h|min-w)-/;
	// Layout rounds to fractions of a pixel.
	const fits = (size: { width: number; height: number }, least: number) =>
		size.width >= least - 0.5 && size.height >= least - 0.5;

	const targetOf = (element: HTMLElement) => {
		const boxes = [element.getBoundingClientRect()];
		if (
			element instanceof HTMLInputElement &&
			["checkbox", "radio", "file"].includes(element.type)
		) {
			for (const label of element.labels ?? [])
				boxes.push(label.getBoundingClientRect());
		}
		return {
			width: Math.max(...boxes.map(({ width }) => width)),
			height: Math.max(...boxes.map(({ height }) => height)),
		};
	};
	const isShown = (element: HTMLElement) => {
		const { width, height } = element.getBoundingClientRect();
		return (
			element.checkVisibility({
				opacityProperty: true,
				visibilityProperty: true,
			}) &&
			// Text for screen readers only (`sr-only`) is one pixel large.
			width > 1 &&
			height > 1
		);
	};
	const isInline = (element: Element) =>
		getComputedStyle(element).display === "inline";
	const hasText = (element: Element) =>
		[...element.childNodes].some(
			(node) => node instanceof Text && /[\p{L}\p{N}]/u.test(node.data),
		);
	const isInSentence = (element: HTMLElement) => {
		if (!element.matches("a") || !isInline(element)) return false;
		let around = element.parentElement!;
		while (!hasText(around) && isInline(around)) around = around.parentElement!;
		return hasText(around);
	};

	return [...document.querySelectorAll<HTMLElement>(INTERACTIVE)].flatMap(
		(element) => {
			if (!isShown(element) || isInSentence(element)) return [];
			const target = targetOf(element);
			const declared = OWN_TOUCH_SIZE.test(element.className);
			if (fits(target, declared ? compact! : min!)) return [];
			return [
				`${Math.round(target.width)}×${Math.round(target.height)} ${element.outerHTML.replace(/\s+/g, " ").slice(0, 200)}`,
			];
		},
	);
}
