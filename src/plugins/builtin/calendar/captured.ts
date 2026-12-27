/** The list captured into the body of a calendar block: its list items, without their marker. */
export function capturedLines(body: string): string[] {
	return body
		.split("\n")
		.filter((line) => line.startsWith("- "))
		.map((line) => line.slice(2));
}
