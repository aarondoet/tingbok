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
} as const;

export type IconName = keyof typeof icons;
