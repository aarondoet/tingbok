/** Path data of the few icons the components draw (16 × 16 view box), so they look alike. */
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
	menu: "M2 3.5h12V5H2zm0 3.75h12v1.5H2zM2 11h12v1.5H2z",
} as const;

export type IconName = keyof typeof icons;
