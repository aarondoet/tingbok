/** Types of the app shell. */

/** A link in the navbar. */
export type NavItem = {
	label: string;
	/** A resolved URL. */
	href: string;
	/** The current page (or its section): marked with `aria-current="page"`. */
	current?: boolean;
};
