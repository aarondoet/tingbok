/** Types of the app shell. */

/** A link in the navbar, the sidebar or a menu. */
export type NavItem = {
	label: string;
	/** A resolved URL. */
	href: string;
	/** The current page (or its section): marked with `aria-current="page"`. */
	current?: boolean;
};

/**
 * Where the signed-in user's account controls render: in the header on wide screens (a menu), or
 * as plain links inside the small-screen menu.
 */
export type UserMode = "bar" | "menu";
