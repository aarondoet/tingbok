/**
 * Server rendering of every gallery example: the components need no JavaScript, and this covers
 * their server build (the browser tests cover the client build).
 */
import { type Component, type ComponentProps, createRawSnippet } from "svelte";
import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import { useLocale } from "../../../../tests/helpers/i18n.ts";
import A from "./A.svelte";
import AExample from "./A.example.svelte";
import BlockquoteExample from "./Blockquote.example.svelte";
import ButtonExample from "./Button.example.svelte";
import ChoiceExample from "./Choice.example.svelte";
import CodeExample from "./Code.example.svelte";
import ComboboxExample from "./Combobox.example.svelte";
import Confirmations from "./Confirmations.svelte";
import { pending, requestConfirmation } from "./confirmations.svelte.ts";
import ConfirmDialog from "./ConfirmDialog.svelte";
import ConfirmDialogExample from "./ConfirmDialog.example.svelte";
import DetailsExample from "./Details.example.svelte";
import DropdownExample from "./Dropdown.example.svelte";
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
import Modal from "./Modal.svelte";
import ModalExample from "./Modal.example.svelte";
import PopoverExample from "./Popover.example.svelte";
import PExample from "./P.example.svelte";
import TableExample from "./Table.example.svelte";
import TabsExample from "./Tabs.example.svelte";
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
			/<form class="flex gap-1">[\s\S]*name="action" value="delete"/,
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
		["Confirmations", Confirmations, /^$/],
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

	it("renders open confirmations", () => {
		const answer = requestConfirmation(
			createRawSnippet(() => ({ render: () => "<p>Sure?</p>" })),
		);
		expect(render(Confirmations).body).toContain("<p>Sure?</p>");
		pending[0]!.args.abort();
		return expect(answer).resolves.toBe(false);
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
		];
		expect(props).toHaveLength(6);
	});
});
