/**
 * Server rendering of every gallery example: the components need no JavaScript, and this covers
 * their server build (the browser tests cover the client build).
 */
import { type Component, type ComponentProps, createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import A from "./A.svelte";
import AlertExample from "./Alert.example.svelte";
import AExample from "./A.example.svelte";
import BadgeExample from "./Badge.example.svelte";
import BlockquoteExample from "./Blockquote.example.svelte";
import BreadcrumbExample from "./Breadcrumb.example.svelte";
import ButtonExample from "./Button.example.svelte";
import CardExample from "./Card.example.svelte";
import ChoiceExample from "./Choice.example.svelte";
import CodeExample from "./Code.example.svelte";
import ComboboxExample from "./Combobox.example.svelte";
import ConfirmDialog from "./ConfirmDialog.svelte";
import ConfirmDialogExample from "./ConfirmDialog.example.svelte";
import DataTableExample from "./DataTable.example.svelte";
import DatePickerExample from "./DatePicker.example.svelte";
import DetailsExample from "./Details.example.svelte";
import DropdownExample from "./Dropdown.example.svelte";
import EmptyStateExample from "./EmptyState.example.svelte";
import FieldExample from "./Field.example.svelte";
import Heading from "./Heading.svelte";
import HeadingExample from "./Heading.example.svelte";
import HrExample from "./Hr.example.svelte";
import IconButton from "./IconButton.svelte";
import IconButtonExample from "./IconButton.example.svelte";
import Img from "./Img.svelte";
import ImgExample from "./Img.example.svelte";
import KbdExample from "./Kbd.example.svelte";
import ListExample from "./List.example.svelte";
import LoadingExample from "./Loading.example.svelte";
import Modal from "./Modal.svelte";
import ModalExample from "./Modal.example.svelte";
import NoScriptNotice from "./NoScriptNotice.svelte";
import NoScriptNoticeExample from "./NoScriptNotice.example.svelte";
import PaginationExample from "./Pagination.example.svelte";
import PopoverExample from "./Popover.example.svelte";
import PExample from "./P.example.svelte";
import Spinner from "./Spinner.svelte";
import TableExample from "./Table.example.svelte";
import TabsExample from "./Tabs.example.svelte";
import TimePickerExample from "./TimePicker.example.svelte";
import { toasts } from "./toast.svelte.ts";
import ToastRegion from "./ToastRegion.svelte";
import ToastExample from "./Toast.example.svelte";
import TooltipExample from "./Tooltip.example.svelte";

const html = (example: Component) =>
	render(example).body.replaceAll(/<!--.*?-->/g, "");

useLocale("en");

describe("server rendering", () => {
	it.each([
		["Heading", HeadingExample, /<h1 [^>]*>Heading level 1<\/h1>[\s\S]*<h6 /],
		["P", PExample, /<p class="[^"]*">The meeting opened/],
		[
			"A",
			AExample,
			/<a href="#agenda" class="[^"]*underline[^"]*">agenda<\/a>/,
		],
		["Ul, Ol, Li", ListExample, /<ul [^>]*><li [^>]*>Budget<\/li>[\s\S]*<ol /],
		["Blockquote", BlockquoteExample, /<blockquote [^>]*>The board/],
		["Code", CodeExample, /<code [^>]*>- \[x\]<\/code>/],
		["Hr", HrExample, /<hr class="[^"]*"\/?>/],
		["Kbd", KbdExample, /<kbd [^>]*>Ctrl<\/kbd>/],
		[
			"Img",
			ImgExample,
			/<img src="data:image\/svg\+xml,[^"]*" alt="A blue square"/,
		],
		[
			"Details",
			DetailsExample,
			/<details [^>]*><summary [^>]*>Attendance<\/summary>[\s\S]*<details [^>]*open/,
		],
		[
			"Table",
			TableExample,
			/<table [^>]*><caption [^>]*>Votes on the budget<\/caption>\s*<thead [^>]*><tr [^>]*><th scope="col"/,
		],
		[
			"Button",
			ButtonExample,
			/<button class="[^"]*bg-danger-700[^"]*" type="button">Delete protocol<\/button>/,
		],
		[
			"IconButton",
			IconButtonExample,
			/<button type="button" aria-label="Close"/,
		],
		[
			"Field, Input, Textarea, Select, Label",
			FieldExample,
			/<label id="[^"]+-label" for="([^"]+)"[^>]*>Title <span[^>]*>\(required\)<\/span><\/label> <input id="\1"[^>]*required[^>]*aria-describedby="\1-hint"/,
		],
		[
			"Checkbox, Radio, Toggle",
			ChoiceExample,
			/<fieldset [^>]*aria-describedby="[^"]+-hint"><legend[^>]*>Notify[\s\S]*type="radio"[\s\S]*role="switch"/,
		],
		[
			"Combobox",
			ComboboxExample,
			/<input type="hidden" name="chair" value="ada"\/?>\s*<input value="Ada Lovelace"[^>]*role="combobox"[\s\S]*name="assignee" value=""/,
		],
		[
			"Modal, Drawer",
			ModalExample,
			/<dialog aria-labelledby="([^"]+)-title"[^>]*>(?![\s\S]*<dialog[^>]* open[ =>])[\s\S]*<h2 id="\1-title"[^>]*>Edit meeting<\/h2>/,
		],
		[
			"ConfirmDialog",
			ConfirmDialogExample,
			/<div class="flex gap-1">[\s\S]*Delete protocol[\s\S]*Purge todos/,
		],
		[
			"Popover",
			PopoverExample,
			/<button[^>]*popovertarget="([^"]+)"[^>]*>Filter<\/button>\s*<div id="\1" popover="auto" role="dialog" aria-label="Filter"/,
		],
		[
			"Dropdown",
			DropdownExample,
			/aria-haspopup="menu"[\s\S]*popover="auto" role="menu"[^>]*aria-label="Protocol actions"[\s\S]*<a role="menuitem" tabindex="-1"[^>]*href="#history"/,
		],
		[
			"Tooltip",
			TooltipExample,
			/aria-describedby="([^"]+)"[\s\S]*<div id="\1" popover="manual" role="tooltip"/,
		],
		[
			"Tabs",
			TabsExample,
			/role="tablist"[\s\S]*aria-selected="true"[\s\S]*role="tabpanel"[\s\S]*hidden/,
		],
		["Toast", ToastExample, />Information<\/button>/],
		[
			"Alert",
			AlertExample,
			/<div class="[^"]*border-danger-300[^"]*" role="alert">/,
		],
		[
			"Badge",
			BadgeExample,
			/<span class="[^"]*bg-green-100[^"]*">Published<\/span>/,
		],
		[
			"Spinner, Skeleton",
			LoadingExample,
			/<span role="status"[\s\S]*Loading protocols…[\s\S]*aria-hidden="true" class="block/,
		],
		[
			"Breadcrumb",
			BreadcrumbExample,
			/<nav aria-label="Breadcrumb"[^>]*><ol [^>]*><li [^>]*><a href="#types"[^>]*>Meeting types<\/a>[\s\S]*<span aria-current="page"[^>]*>Protocol of 24 December<\/span>/,
		],
		[
			"Card",
			CardExample,
			/<section aria-labelledby="([^"]+)-title"[^>]*><header [^>]*><h2 [^>]*id="\1-title">Board meeting<\/h2>[\s\S]*<footer [^>]*>[\s\S]*12 protocols/,
		],
		[
			"EmptyState",
			EmptyStateExample,
			/<span aria-hidden="true"[^>]*><svg[\s\S]*<h2 [^>]*>No protocols yet<\/h2>[\s\S]*<a href="#new"/,
		],
		[
			"Pagination",
			PaginationExample,
			/<nav aria-label="Pagination"[^>]*><ul [^>]*><li><span aria-disabled="true"[\s\S]*<a href="\?page=1" aria-label="Page 1" aria-current="page"[\s\S]*<a href="\?page=2" rel="next"[\s\S]*<nav aria-label="Search results"/,
		],
		[
			"DataTable",
			DataTableExample,
			/<label hidden=""><input type="checkbox"[^>]*aria-label="Select all rows"[\s\S]*<th scope="col" aria-sort="descending"[^>]*><a href="\?sort=date&amp;dir=ascending"[\s\S]*name="protocol" value="p1" aria-label="Select Board meeting"[\s\S]*<th scope="row"[\s\S]*Board meeting[\s\S]*<nav aria-label="Protocol pages"[\s\S]*<td colspan="4"[^>]*>[\s\S]*No archived protocols/,
		],
		[
			"DatePicker",
			DatePickerExample,
			/<div class="[^"]*noscript:hidden[^"]*"><input type="text" value="12\/24\/2026"(?![^>]*name=)[^>]*>\s*<button type="button" aria-label="Choose date"[\s\S]*?<input type="date" id="[^"]+" name="date" value="2026-12-24" min="2026-12-01" max="2026-12-31"[^>]*class="[^"]*not-noscript:hidden"[\s\S]*popover="auto" role="dialog"[\s\S]*<input type="date" id="[^"]+" name="due" value=""/,
		],
		[
			"TimePicker",
			TimePickerExample,
			/<input type="text" value="2:30 AM"(?![^>]*name=)[\s\S]*aria-label="Choose time"[\s\S]*?<input type="time" id="[^"]+" name="start" value="02:30" step="1800"[^>]*class="[^"]*not-noscript:hidden"[\s\S]*>The clocks go forward that day, so this time does not exist\. It becomes 3:30\sAM\.\s*<\/p>[\s\S]*role="listbox"[\s\S]*>8:00\sAM\s*<\/li>[\s\S]*name="reminder" value="" min="08:00" max="18:00" step="900"/,
		],
		[
			"NoScriptNotice",
			NoScriptNoticeExample,
			/^<noscript><div class="[^"]*border-amber-300[^"]*">[\s\S]*<p class="font-semibold">This page needs JavaScript<\/p>[\s\S]*<p>Turn on JavaScript in your browser to use it\.<\/p>\s*<p><a href="#read-only"[^>]*>Open the read-only view<\/a><\/p>[\s\S]*<\/noscript>$/,
		],
		[
			"NoScriptNotice without a read-only view",
			NoScriptNotice,
			/^<noscript>(?![\s\S]*<a )[\s\S]*This page needs JavaScript[\s\S]*<\/noscript>$/,
		],
		[
			"ToastRegion",
			ToastRegion,
			/<section aria-label="Notifications"[^>]*><div role="alert"[^>]*><\/div> <div role="status"/,
		],
	])("%s", (_name, example, pattern) => {
		expect(html(example as Component)).toMatch(pattern);
	});
});

describe("server rendering of open layers", () => {
	it("renders a confirmation dialog with its type-the-name field", () => {
		const body = render(ConfirmDialog, {
			props: {
				title: "Delete?",
				confirmLabel: "Delete protocol",
				confirmName: "Budget",
				onconfirm() {},
				onabort() {},
				children: createRawSnippet(() => ({
					render: () => "<span>Gone.</span>",
				})),
			},
		}).body.replaceAll(/<!--.*?-->/g, "");
		expect(body).toMatch(
			/To confirm, type “Budget”\.[\s\S]*disabled[^>]*>\s*Delete protocol/,
		);
	});

	it("renders toasts", () => {
		toasts.push(
			{ id: -1, kind: "info", text: "Saved." },
			{ id: -2, kind: "error", text: "Failed." },
		);
		try {
			expect(html(ToastRegion as Component)).toMatch(
				/role="alert"[^>]*>[\s\S]*Failed\.[\s\S]*role="status"[^>]*>[\s\S]*Saved\./,
			);
		} finally {
			toasts.splice(0);
		}
	});
});

describe("required props", () => {
	it("are enforced by the types", () => {
		const props: [
			ComponentProps<typeof Heading>,
			ComponentProps<typeof A>,
			ComponentProps<typeof Img>,
			ComponentProps<typeof IconButton>,
			ComponentProps<typeof Modal>,
			ComponentProps<typeof ConfirmDialog>,
			ComponentProps<typeof Spinner>,
		] = [
			// @ts-expect-error: a heading needs its level
			{ children: (() => {}) as never },
			// @ts-expect-error: a link needs an href
			{ children: (() => {}) as never },
			// @ts-expect-error: an image needs alt text ("" for a decorative one)
			{ src: "x.png" },
			// @ts-expect-error: an icon button needs its label
			{ icon: (() => {}) as never },
			// @ts-expect-error: a modal needs its title
			{ children: (() => {}) as never },
			// @ts-expect-error: a confirmation needs the verb of its button
			{
				title: "Delete?",
				onconfirm() {},
				onabort() {},
				children: (() => {}) as never,
			},
			// @ts-expect-error: a spinner needs its label
			{},
		];
		expect(props).toHaveLength(7);
	});
});
