/**
 * Core message keys, as the SDK's components import them for their built-in texts:
 * `import close from "virtual:i18n/m/ui_close"`. The host resolves the specifiers (and so does the
 * testkit's preset outside the host).
 */
declare module "virtual:i18n/m/*" {
	const message: {
		(
			inputs?: Record<string, unknown>,
			options?: { locale?: string; timeZone?: string },
		): string;
		parts(
			inputs?: Record<string, unknown>,
			options?: { locale?: string; timeZone?: string },
		): import("./types.ts").Part[];
		readonly key: string;
	};
	export default message;
}
