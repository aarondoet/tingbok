/**
 * Test helper: the error a remote call rejects with when the server refused the action with a reason (the
 * typed error `action-refused`, whose body carries the message in the request's language).
 */
export function refusal(message: string): Error {
	return Object.assign(new Error("refused"), {
		status: 409,
		body: { code: "action-refused", message },
	});
}
