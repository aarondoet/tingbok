/** A value of a block's front matter as a line of text: lists with commas, objects as `key: value`. */
export function fieldTextOf(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (typeof value !== "object") return String(value);
	const parts = Array.isArray(value)
		? value.map(fieldTextOf)
		: Object.entries(value).map(([key, inner]) => {
				const text = fieldTextOf(inner);
				return text === "" ? "" : `${key}: ${text}`;
			});
	return parts.filter((part) => part !== "").join(", ");
}
