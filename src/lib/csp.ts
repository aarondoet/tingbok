/**
 * The Content-Security-Policy nonce of the page. SvelteKit gives every script it renders a nonce, and
 * the browser keeps it in the element's `nonce` property (the attribute is hidden from the DOM). Code
 * that creates its own `<style>` elements needs it too: CodeMirror's style module does, and without the
 * nonce the policy refuses the style (SPEC §12.3). Empty when the page has no nonce, such as in tests.
 */
export function pageNonce(doc: Document = document): string {
	return doc.querySelector<HTMLScriptElement>("script[nonce]")?.nonce ?? "";
}
