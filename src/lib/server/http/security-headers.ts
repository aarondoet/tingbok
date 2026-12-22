/**
 * Secure headers of every response the app serves (SPEC §12.3). A response that sets a header itself
 * keeps it: the attachment and export routes already carry their own `content-security-policy`, and
 * `x-robots-tag` is decided by the SEO handle. HTML pages get their Content-Security-Policy from
 * SvelteKit (`csp` in vite.config.ts, with a nonce for every script). Every other response gets the
 * policy below, which forbids all loading and framing.
 */
import type { Handle } from "@sveltejs/kit/hooks";

/**
 * The headers of a response that has none of its own, by name (lower case). There is deliberately no
 * `Cross-Origin-Opener-Policy`: with `same-origin` (and with `same-origin-allow-popups`) the browser
 * (WebKit in the e2e suite) loses the page in the sign-in round trip to the identity provider, so the
 * sign-in journeys fail (`tests/e2e/auth.test.ts`, `sessions.test.ts`). The other headers protect the
 * same pages from framing and sniffing.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
	"x-content-type-options": "nosniff",
	"referrer-policy": "strict-origin-when-cross-origin",
	"x-frame-options": "DENY",
	"permissions-policy":
		"camera=(), geolocation=(), microphone=(), payment=(), usb=()",
};

/** The policy of a response that is not an HTML page: it may load and run nothing. */
export const NON_HTML_CONTENT_SECURITY_POLICY =
	"default-src 'none'; frame-ancestors 'none'; base-uri 'none'";

/**
 * The page's policy with its script nonce also allowed for styles. SvelteKit adds a nonce to `style-src`
 * only when it renders a style itself, so a style the page creates at run time (CodeMirror does) would be
 * refused. The nonce is the page's own, so the policy stays nonce-based and `unsafe-inline` free. A
 * policy that already allows inline styles (the development server) is left as it is.
 */
export function withStyleNonce(policy: string): string {
	const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
	if (nonce === undefined) return policy;
	return policy
		.split(";")
		.map((part) => {
			const directive = part.trim();
			// A development page allows inline styles, which a nonce would switch off: leave it alone.
			return directive.startsWith("style-src ") &&
				!directive.includes(`'nonce-`) &&
				!directive.includes("'unsafe-inline'")
				? `${directive} 'nonce-${nonce}'`
				: directive;
		})
		.join("; ");
}

/**
 * Strict-Transport-Security for an https instance: one year, for this host only (no subdomains, no
 * preload list). The instance's origin comes from `PUBLIC_URL`, so its scheme is the request's scheme.
 */
export const HSTS = "max-age=31536000";

/** Adds `SECURITY_HEADERS` to every response that does not set them. */
export const handleSecurityHeaders: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
		if (!response.headers.has(name)) response.headers.set(name, value);
	}
	if (
		event.url.protocol === "https:" &&
		!response.headers.has("strict-transport-security")
	) {
		response.headers.set("strict-transport-security", HSTS);
	}
	const policy = response.headers.get("content-security-policy");
	if (policy !== null) {
		response.headers.set("content-security-policy", withStyleNonce(policy));
	}
	if (
		policy === null &&
		!response.headers.get("content-type")?.startsWith("text/html")
	) {
		response.headers.set(
			"content-security-policy",
			NON_HTML_CONTENT_SECURITY_POLICY,
		);
	}
	return response;
};
