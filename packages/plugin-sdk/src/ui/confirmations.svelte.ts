/**
 * Asking for confirmation before an action (with `ConfirmDialog` as the usual snippet). A stand-in,
 * with the same shape, for the confirmations of `@aaron/svelte-enhanced-form`, which replaces it
 * once that package can be installed here.
 *
 * `requestConfirmation(snippet, data)` renders the snippet in `Confirmations` (placed once in the
 * root layout) and resolves to whether `confirm` or `abort` was called. `confirmSubmit(snippet)`
 * is an attachment for a `<form>` that asks before every submission. Without JavaScript neither
 * runs, so the form is sent straight away: the server checks every action anyway.
 */
import type { Snippet } from "svelte";
import type { Attachment } from "svelte/attachments";

/** What a confirmation snippet receives. Only the first call of `confirm` or `abort` counts. */
export type ConfirmationArgs<Data = undefined> = {
	confirm: () => void;
	abort: () => void;
	data: Data;
	/** The button the form was submitted with (`confirmSubmit` only). */
	submitter: HTMLElement | null;
};

export type ConfirmationSnippet<Data = undefined> = Snippet<
	[ConfirmationArgs<Data>]
>;

type Pending = {
	id: number;
	snippet: ConfirmationSnippet<never>;
	args: ConfirmationArgs<never>;
};

/** The open confirmations, rendered by `Confirmations`. */
export const pending: Pending[] = $state([]);
let next = 0;

/** Shows `snippet` and resolves to `true` once it calls `confirm`, `false` once it calls `abort`. */
export function requestConfirmation<Data = undefined>(
	snippet: ConfirmationSnippet<Data>,
	data?: Data,
): Promise<boolean> {
	return ask(snippet, data, null).answer;
}

/** Opens a confirmation; `cancel()` closes it as if aborted. */
function ask<Data>(
	snippet: ConfirmationSnippet<Data>,
	data: Data | undefined,
	submitter: HTMLElement | null,
): { answer: Promise<boolean>; cancel: () => void } {
	const id = next++;
	let settle!: (confirmed: boolean) => void;
	const answer = new Promise<boolean>((resolve) => {
		settle = (confirmed) => {
			const index = pending.findIndex((entry) => entry.id === id);
			if (index === -1) return;
			pending.splice(index, 1);
			resolve(confirmed);
		};
	});
	pending.push({
		id,
		snippet: snippet as ConfirmationSnippet<never>,
		args: {
			confirm: () => settle(true),
			abort: () => settle(false),
			data: data as never,
			submitter,
		},
	});
	return { answer, cancel: () => settle(false) };
}

export type ConfirmSubmitOptions<Data> = {
	data?: Data;
	/** Whether this submission needs a confirmation (e.g. only for the "Delete" button). */
	when?: (submitter: HTMLElement | null) => boolean;
};

/**
 * `<form {@attach confirmSubmit(snippet)}>`: asks before the form is submitted and submits it
 * again, with the same button, once confirmed. Runs before the form's other submit handlers
 * (a remote form's included), which see only the confirmed submission. While a confirmation is
 * open, further submissions are ignored; removing the form aborts it.
 */
export function confirmSubmit<Data = undefined>(
	snippet: ConfirmationSnippet<Data>,
	options: ConfirmSubmitOptions<Data> = {},
): Attachment<HTMLFormElement> {
	return (form) => {
		let confirmed = false;
		let open: ReturnType<typeof ask> | undefined;

		async function onsubmit(event: SubmitEvent) {
			if (confirmed) return;
			const submitter = event.submitter;
			if (options.when && !options.when(submitter)) return;
			event.preventDefault();
			event.stopImmediatePropagation();
			if (open) return;
			open = ask(snippet, options.data, submitter);
			const ok = await open.answer;
			open = undefined;
			if (!ok || !form.isConnected) return;
			confirmed = true;
			try {
				form.requestSubmit(submitter);
			} finally {
				confirmed = false;
			}
		}

		// The capture phase runs before the form's own (bubbling) submit listeners.
		form.addEventListener("submit", onsubmit, { capture: true });
		return () => {
			form.removeEventListener("submit", onsubmit, { capture: true });
			open?.cancel();
		};
	};
}
