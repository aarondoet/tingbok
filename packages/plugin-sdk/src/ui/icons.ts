/** Path data of the icons that components draw and plugins name (16 × 16 view box), so they look alike. */
export const icons = {
	close:
		"M4.3 3.2 8 6.9l3.7-3.7 1.1 1.1L9.1 8l3.7 3.7-1.1 1.1L8 9.1l-3.7 3.7-1.1-1.1L6.9 8 3.2 4.3z",
	check: "m6.2 11.6-3.5-3.5 1.1-1.1 2.4 2.4 6-6 1.1 1.1z",
	info: "M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Zm-.75 3h1.5v1.5h-1.5V4Zm0 3h1.5v5h-1.5V7Z",
	success:
		"M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Zm-1.2 10.1L3.9 8.2 5 7.1l1.8 1.8 4.2-4.2 1.1 1.1-5.3 5.3Z",
	warning:
		"M8 1 .5 14.5h15L8 1Zm-.75 4.5h1.5v4.5h-1.5V5.5Zm0 5.75h1.5v1.5h-1.5v-1.5Z",
	danger:
		"M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Zm-.75 3.5h1.5v5h-1.5v-5Zm0 6.25h1.5v1.5h-1.5v-1.5Z",
	chevronDown: "m8 11.4-5-5 1.1-1.1L8 9.2l3.9-3.9L13 6.4z",
	chevronUp: "m8 4.6-5 5 1.1 1.1L8 6.8l3.9 3.9L13 9.6z",
	chevronLeft: "m4.6 8 5 5 1.1-1.1L6.8 8l3.9-3.9L9.6 3z",
	chevronRight: "m11.4 8-5 5-1.1-1.1L9.2 8 5.3 4.1 6.4 3z",
	sortable: "m8 2 3.5 4h-7zm0 12-3.5-4h7z",
	calendar: "M4 1h1.5v1.5h5V1H12v1.5h2.5v12h-13v-12H4V1Zm-1 5v7h10V6H3Z",
	clock:
		"M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Zm0 1.5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11ZM7.25 4h1.5v3.7l2.6 1.5-.75 1.3-3.35-1.95V4Z",
	archive: "M1.5 2h13v3.5h-13V2ZM2.5 6.5h11V14h-11V6.5ZM6 8v1.5h4V8H6Z",
	"file-text":
		"M3 1h6.5L13 4.5V15H3V1ZM4.5 2.5v11h7V5.5H9v-3H4.5ZM6 7h4v1.2H6V7ZM6 9.6h4v1.2H6V9.6Z",
	gavel:
		"M8.5 1.5l5 5-3 3-5-5 3-3ZM6.6 6.6l1.8 1.8-5.2 5.2-1.8-1.8 5.2-5.2ZM8 13h6.5v1.5H8V13Z",
	"list-checks":
		"M2.9 5.6 1 3.7l.9-.9 1 1 2-2 .9.9-2.9 2.9ZM2.9 12.6 1 10.7l.9-.9 1 1 2-2 .9.9-2.9 2.9ZM7.5 3H15v1.5H7.5V3ZM7.5 10H15v1.5H7.5V10Z",
	note: "M2 2h12v8l-4 4H2V2ZM3.5 3.5v9H9V9h3.5V3.5h-9Z",
	paperclip:
		"M5 4a3 3 0 0 1 6 0v7a2 2 0 0 1-4 0V5h1.5v6a.5.5 0 0 0 1 0V4a1.5 1.5 0 0 0-3 0v7a3 3 0 0 0 6 0V5H14v6a4.5 4.5 0 0 1-9 0V4Z",
	pin: "M8 1a5 5 0 0 0-5 5c0 3.5 5 9 5 9s5-5.5 5-9a5 5 0 0 0-5-5ZM8 4a2 2 0 0 1 0 4 2 2 0 0 1 0-4Z",
	plus: "M7.25 2.5h1.5v4.75h4.75v1.5H8.75v4.75h-1.5V8.75H2.5v-1.5h4.75V2.5Z",
	square: "M2 2h12v12H2V2ZM3.5 3.5v9h9v-9h-9Z",
	"square-check":
		"M2 2h12v12H2V2ZM3.5 3.5v9h9v-9h-9ZM6.9 10.9 4.5 8.5l1.1-1.1 1.3 1.3 3.5-3.5 1.1 1.1-4.6 4.6Z",
	"square-half": "M2 2h12v12H2V2ZM8 3.5v9h4.5v-9H8Z",
	"square-pen":
		"M2 3h6v1.5H3.5v8h8V8H13v6H2V3ZM12.5 1.5l2 2-6 6-2.6.6.6-2.6 6-6Z",
	"square-x":
		"M2 2h12v12H2V2ZM3.5 3.5v9h9v-9h-9ZM5.8 4.9 8 7.1l2.2-2.2 1 1L9 8l2.2 2.1-1 1L8 8.9l-2.2 2.2-1-1L7 8 4.8 5.9z",
	star: "m8 1.3 2.1 4.3 4.7.7-3.4 3.3.8 4.7L8 12.1l-4.2 2.2.8-4.7L1.2 6.3l4.7-.7L8 1.3Z",
	user: "M8 1.5a3.25 3.25 0 1 0 0 6.5 3.25 3.25 0 0 0 0-6.5ZM2 14.5c0-3.2 2.7-5 6-5s6 1.8 6 5H2Z",
	users:
		"M5.5 2.5a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5ZM.5 13.5c0-2.8 2.2-4.3 5-4.3s5 1.5 5 4.3H.5ZM11 3a2.4 2.4 0 1 0 0 4.8A2.4 2.4 0 0 0 11 3ZM11.6 9c2.2.2 3.9 1.6 3.9 4.5H12c0-2-.1-3.3-1.3-4.4.3-.1.6-.1.9-.1Z",
	x: "M4.3 3.2 8 6.9l3.7-3.7 1.1 1.1L9.1 8l3.7 3.7-1.1 1.1L8 9.1l-3.7 3.7-1.1-1.1L6.9 8 3.2 4.3z",
} as const;

export type IconName = keyof typeof icons;

/** Path data starts with a move to a point, which no name of the set does. */
const PATH_DATA = /^\s*[Mm]\s*[-+.\d][\d\s.,+\-a-zA-Z]*$/;

/**
 * The path data of an icon: a name of the set, or path data a plugin brings itself (a 16 × 16 view box).
 * Nothing for any other text, so an icon that a later version knows is left out and not shown as a word.
 */
export function iconPath(icon: string): string | undefined {
	if (Object.hasOwn(icons, icon)) return icons[icon as IconName];
	return PATH_DATA.test(icon) ? icon : undefined;
}
