/** Opening and closing a native `<dialog>` as a modal, with the focus given back afterwards. */

/**
 * Shows the dialog as a modal: the rest of the page becomes inert, Escape closes it, and the focus
 * moves inside (to the element with `autofocus`, or the first focusable one). When it closes, the
 * element that had the focus before gets it back.
 */
export function openModal(dialog: HTMLDialogElement): void {
	const previous = document.activeElement;
	dialog.addEventListener(
		"close",
		() => {
			if (previous instanceof HTMLElement && previous.isConnected) {
				previous.focus();
			}
		},
		{ once: true },
	);
	dialog.showModal();
}
