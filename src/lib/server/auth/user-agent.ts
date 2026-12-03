/**
 * A short summary of a browser's user-agent string for the session list: the browser and the
 * operating system, such as Firefox on Linux. Only the common ones are recognised; anything
 * else has no summary and is shown as the raw text.
 */
export type BrowserSummary = { browser: string; system: string };

/** Checked in order: Edge and the iOS builds also name Chrome or Safari. */
const BROWSERS: [RegExp, string][] = [
	[/\bEdg(e|A|iOS)?\//, "Edge"],
	[/\b(Firefox|FxiOS)\//, "Firefox"],
	[/\b(Chrome|CriOS|HeadlessChrome)\//, "Chrome"],
	[/\bVersion\/[\d.]+.*\bSafari\//, "Safari"],
];

/** Checked in order: iOS mentions Mac OS X, Android mentions Linux. */
const SYSTEMS: [RegExp, string][] = [
	[/\b(iPhone|iPad|iPod)\b/, "iOS"],
	[/\bAndroid\b/, "Android"],
	[/\bWindows\b/, "Windows"],
	[/\b(Macintosh|Mac OS X)\b/, "macOS"],
	[/\b(Linux|X11|CrOS)\b/, "Linux"],
];

const first = (list: [RegExp, string][], text: string) =>
	list.find(([pattern]) => pattern.test(text))?.[1];

/** The browser and operating system named by `userAgent`, when both are recognised. */
export function summarizeUserAgent(
	userAgent: string | null | undefined,
): BrowserSummary | null {
	if (!userAgent) return null;
	const browser = first(BROWSERS, userAgent);
	const system = first(SYSTEMS, userAgent);
	return browser && system ? { browser, system } : null;
}
