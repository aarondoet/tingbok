/** Types of the navigation and container components. */
import type { Snippet } from "svelte";

/** A page above the current one in a `Breadcrumb`. */
export type BreadcrumbItem = {
	label: string;
	/** A resolved URL. */
	href: string;
};

/** How a `DataTable` column is sorted. */
export type SortDirection = "ascending" | "descending";

/** A column of a `DataTable`. */
export type DataTableColumn<Row> = {
	/** Identifies the column, e.g. in `sortHref`. */
	id: string;
	/** The header text, from a message. */
	header: string;
	/** Renders the column's cell of a row. */
	cell: Snippet<[Row]>;
	/** `end` for numbers. Default `start`. */
	align?: "start" | "end";
	/** The header links to sorting by this column (needs `sortHref`). */
	sortable?: boolean;
	/** The cells are row headers (`<th scope="row">`), typically the name column. */
	rowHeader?: boolean;
};

/** Row selection in a `DataTable`: one checkbox per row, sent with the surrounding form. */
export type DataTableSelection<Row> = {
	/** The checkboxes' form field name; each sends its row's key. */
	name: string;
	/** The accessible name of a row's checkbox, from a message ("Select Budget meeting"). */
	rowLabel: (row: Row) => string;
};
