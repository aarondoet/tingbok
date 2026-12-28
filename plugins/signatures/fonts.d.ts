/** A font file as a `data:` URL, as the build includes it. */
declare module "*.ttf?inline" {
	const dataUrl: string;
	export default dataUrl;
}
