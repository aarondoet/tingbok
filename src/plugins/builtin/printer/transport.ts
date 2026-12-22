/*
 * The HTTP transport of IPP: one POST of an `application/ipp` body to the printer's URI. A failure is
 * classified by whether the request may have reached the printer. A failure before the request was
 * sent (no name, a refused connection, a TLS failure) is safe to retry. A connection lost after the
 * request was sent is not: the job may have printed, so it is never sent again automatically
 * (SPEC 9.4, the ambiguity rule).
 */

/** A request that failed. `beforeSend` says whether the printer can have received it. */
export class IppSendError extends Error {
	override name = "IppSendError";
	readonly beforeSend: boolean;

	constructor(message: string, beforeSend: boolean, options?: ErrorOptions) {
		super(message, options);
		this.beforeSend = beforeSend;
	}
}

/** The codes of a failure that happened before any byte of the request left. */
const BEFORE_SEND = new Set([
	"ECONNREFUSED",
	"ENOTFOUND",
	"EAI_AGAIN",
	"EHOSTUNREACH",
	"ENETUNREACH",
	"UND_ERR_CONNECT_TIMEOUT",
]);

/** The codes of a TLS failure while connecting (a certificate or a handshake problem). */
const TLS_FAILURE =
	/^(ERR_TLS_|ERR_OSSL_|CERT_|UNABLE_TO_|SELF_SIGNED_|DEPTH_ZERO_)/;

/** The code of the cause of a failed `fetch`, or of the error itself. */
function codeOf(error: unknown): string | undefined {
	const cause = (error as { cause?: { code?: unknown } } | undefined)?.cause;
	const code = cause?.code ?? (error as { code?: unknown } | undefined)?.code;
	return typeof code === "string" ? code : undefined;
}

/** Whether a failed request can have reached the printer. */
export function beforeSend(error: unknown): boolean {
	const code = codeOf(error);
	return (
		code !== undefined && (BEFORE_SEND.has(code) || TLS_FAILURE.test(code))
	);
}

/** The HTTP URI of an `ipp://` or `ipps://` URI (IPP runs over HTTP; the default port is 631). */
export function httpUri(uri: string): string {
	const parsed = new URL(uri);
	if (parsed.protocol !== "ipp:" && parsed.protocol !== "ipps:") {
		throw new IppSendError(`Not an IPP URI: ${uri}`, true);
	}
	const scheme = parsed.protocol === "ipps:" ? "https" : "http";
	const host = parsed.port === "" ? `${parsed.host}:631` : parsed.host;
	return `${scheme}://${host}${parsed.pathname}${parsed.search}`;
}

/** The plugin's outgoing HTTP client (`ctx.http`): the allow-list of the instance decides which printers it reaches. */
export type IppHttp = {
	fetch(
		url: string,
		init: {
			method: string;
			headers: Record<string, string>;
			body: BodyInit;
			timeoutMs: number;
		},
	): Promise<Response>;
};

/**
 * Posts an IPP message and returns the response bytes. Throws `IppSendError`: before sending when the
 * printer's address is refused or cannot be reached, and after sending when the connection breaks or the
 * reply is cut short. The request goes through `http`, so it is subject to the printers' allow-list
 * (`PRINTER_ALLOW_PRIVATE`, ADR 0067, SPEC §12.3).
 */
export async function sendIpp(
	uri: string,
	body: Uint8Array,
	{ http, timeoutMs = 30_000 }: { http: IppHttp; timeoutMs?: number },
): Promise<Uint8Array> {
	const target = httpUri(uri);
	let response: Response;
	try {
		response = await http.fetch(target, {
			method: "POST",
			headers: { "content-type": "application/ipp" },
			// A copy with a plain buffer, which `fetch` accepts as a body in every runtime.
			body: new Uint8Array(body),
			timeoutMs,
		});
	} catch (error) {
		// The instance's allow-list refused the printer's address before any byte left (the host's check
		// names its error "OutboundTargetError"; the plugin contract has no class for it).
		if (error instanceof Error && error.name === "OutboundTargetError") {
			throw new IppSendError("The printer's address is not allowed", true, {
				cause: error,
			});
		}
		throw new IppSendError(
			beforeSend(error)
				? "The printer cannot be reached"
				: "The connection to the printer was lost",
			beforeSend(error),
			{ cause: error },
		);
	}
	try {
		return new Uint8Array(await response.arrayBuffer());
	} catch (error) {
		throw new IppSendError("The printer's reply was cut short", false, {
			cause: error,
		});
	}
}
