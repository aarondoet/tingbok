/** Saves bytes or text the page holds as a download of the browser. */
export function saveFile(
	content: string | Uint8Array<ArrayBuffer>,
	{ name, type }: { name: string; type: string },
): void {
	const url = URL.createObjectURL(new Blob([content], { type }));
	const link = document.createElement("a");
	link.href = url;
	link.download = name;
	link.click();
	URL.revokeObjectURL(url);
}
