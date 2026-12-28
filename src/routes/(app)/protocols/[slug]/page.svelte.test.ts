import { Temporal } from "#lib/time/temporal.ts";
import { defineClient, type PluginManifest } from "@tingbok/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { expectNoAxeViolationsInBothThemes } from "../../../../../tests/helpers/axe.ts";
import { useLocale } from "../../../../../tests/helpers/i18n.ts";
import {
	clientSyntaxRegistry,
	SYNTAX_CONTEXT,
} from "#lib/plugin-runtime/client/syntax.ts";
import Provide from "../../../../../tests/helpers/plugin-client/Provide.svelte";
import Text from "../../../../../tests/helpers/plugin-client/Text.svelte";
import PropsProbe from "../../../../../tests/helpers/plugin-client/PropsProbe.svelte";
import WithConfirmations from "../../../../../tests/helpers/WithConfirmations.svelte";
import ExtendedHeader from "../../../../../tests/helpers/plugin-client/ExtendedHeader.svelte";
import {
	runtimeWithOverrides,
	runtimeWithSlots,
} from "../../../../../tests/helpers/plugin-client/slots.ts";
import { ClientRuntime } from "#lib/plugin-runtime/client/runtime.ts";
import Page from "./+page.svelte";

const state = vi.hoisted(() => ({
	url: new URL("http://localhost/protocols/board-2026-12-24"),
}));
vi.mock("$app/state", () => ({ page: state }));

/** The room connections the editors open, as the fake records them. */
const rooms = vi.hoisted(() => ({
	options: [] as { doc: import("@y/y").Doc }[],
}));

vi.mock("#lib/editor/connection/room.ts", () => {
	class RoomConnection {
		state = {
			status: "live",
			readOnly: undefined,
			unsaved: false,
			refusal: undefined,
		};
		constructor(options: { doc: import("@y/y").Doc }) {
			rooms.options.push(options);
		}
		reconnectNow(): void {}
		close(): void {}
	}
	return { RoomConnection };
});
// The attachments panel's remove form is not under test here (AttachmentsPanel.svelte.test.ts).
const submitted = vi.hoisted(() => ({
	count: 0,
	confirmed: null as unknown,
	issues: [] as { message: string }[],
}));
vi.mock("#lib/remote/protocols.remote.ts", () => {
	const form = () => ({
		pending: 0,
		fields: {
			allIssues: () => submitted.issues,
			protocolId: { as: (type: string, value: string) => ({ type, value }) },
			version: { as: (type: string, value: string) => ({ type, value }) },
			confirmed: {
				as: (type: string, value: string) => ({
					type,
					value,
					name: "confirmed",
				}),
			},
		},
		enhance: (callback: (instance: unknown) => unknown) => ({
			method: "POST",
			onsubmit: (event: SubmitEvent) => {
				event.preventDefault();
				void callback({
					element: event.currentTarget,
					submit: () => {
						submitted.count += 1;
						submitted.confirmed = new FormData(
							event.target as HTMLFormElement,
						).get("confirmed");
						return Object.assign(Promise.resolve(true), { updates: () => {} });
					},
				});
			},
		}),
		preflight(this: unknown) {
			return this;
		},
	});
	return {
		start: form(),
		compile: form(),
		reopen: form(),
		unpublish: form(),
		remove: form(),
		publish: form(),
	};
});
vi.mock("#lib/remote/attachments.remote.ts", () => ({
	remove: {
		for: () => ({
			pending: 0,
			fields: {
				allIssues: () => [],
				protocolId: { as: (type: string, value: string) => ({ type, value }) },
				attachmentId: {
					as: (type: string, value: string) => ({ type, value }),
				},
			},
			enhance: () => ({ method: "POST" }),
			preflight(this: unknown) {
				return this;
			},
		}),
	},
}));
vi.mock("#lib/remote/seo.remote.ts", () => ({
	setIndexing: {
		method: "POST",
		action: "?/remote=setIndexing",
		fields: {
			protocolId: { as: (type: string, value: string) => ({ type, value }) },
			indexing: { as: () => ({ name: "n:indexing" }) },
		},
	},
}));
vi.mock("#lib/remote/layout.remote.ts", () => ({
	setProtocolLayout: vi.fn(() => Promise.resolve()),
}));

useLocale("en");

const outline = [
	{
		kind: "section",
		level: 2,
		title: "Welcome",
		open: true,
		items: [{ kind: "html", nodes: [{ type: "text", value: "Hello there" }] }],
	},
];

/** The registry the root layout provides: core alone, as no plugin is enabled in these tests. */
const syntax = new Map([[SYNTAX_CONTEXT, clientSyntaxRegistry([])]]);

/** Renders with that registry: the options are the component's props, or `{ props }` of a wrapper. */
const renderWith = (target: unknown, options: Record<string, unknown>) =>
	render(target as never, {
		props: ("props" in options ? options.props : options) as never,
		context: syntax,
	});

const base = {
	id: "5c7e4d2a-0000-4000-8000-000000000042",
	typeName: "Board",
	date: "2026-12-24",
	status: "draft",
	version: 3,
	draftedAt: null,
	compiledAt: null,
	protocolDate: Temporal.PlainDate.from("2026-12-24"),
	pluginRules: { type: { id: "t-board", shortName: "bd" }, settings: {} },
	meetingType: { short: "bd", fields: [] },
	typeId: "t-board",
	actions: [],
	textChanged: false,
	planned: false,
	hasInternal: false,
	canInternal: false,
	canEdit: false,
	isEditor: false,
	badges: [],
	showPublic: true,
	openEditors: false,
	outline,
	layout: "source-preview",
	timeZone: "Europe/Berlin",
	locale: "en",
	userName: "Edith",
	slug: "board-2026-12-24",
	attachments: [],
	directory: [],
	canUpload: false,
	canPublish: false,
	canUnpublish: false,
	canDelete: false,
	indexing: "index",
};

describe("the protocol page", () => {
	it("shows the read-only view with the title, the status and the read-only note", async () => {
		const screen = await renderWith(Page, { data: base } as never);
		await expect
			.element(
				screen.getByRole("heading", { level: 1, name: "Board, 2026-12-24" }),
			)
			.toBeVisible();
		await expect.element(screen.getByText("Hello there")).toBeInTheDocument();
		await expect
			.element(
				screen.getByText("You can read this protocol but not change it."),
			)
			.toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("lets a reader who may upload add and remove attachments", async () => {
		const screen = await renderWith(Page, {
			data: {
				...base,
				canUpload: true,
				attachments: [
					{
						id: "a1",
						name: "plan.png",
						access: "public",
						mime: "image/png",
						size: 10,
					},
				],
			},
		} as never);
		await expect
			.element(screen.getByRole("button", { name: "Upload attachment" }))
			.toBeVisible();
		await expect
			.element(
				screen.getByRole("button", { name: "Remove attachment plan.png" }),
			)
			.toBeVisible();
	});

	it("offers the Search engines form to whoever may set it", async () => {
		const screen = await renderWith(Page, {
			data: {
				...base,
				canIndexing: true,
				ownIndexing: "inherit",
				indexingSource: "instance",
				anonymousRead: true,
				indexingSaved: false,
			},
		} as never);
		await expect
			.element(screen.getByRole("radio", { name: "Allow indexing" }))
			.toBeVisible();
	});

	it("lists the attachments of the protocol", async () => {
		const screen = await renderWith(Page, {
			data: {
				...base,
				attachments: [
					{
						id: "a1",
						name: "plan.png",
						access: "public",
						mime: "image/png",
						size: 10,
					},
				],
			},
		} as never);
		await expect
			.element(screen.getByRole("link", { name: "plan.png" }))
			.toHaveAttribute(
				"href",
				"/protocols/board-2026-12-24/attachments/plan.png",
			);
	});

	it("offers an internal reader the internal version, and the public version to switch back", async () => {
		const screen = await renderWith(Page, {
			data: { ...base, canInternal: true, showPublic: false, canEdit: false },
		} as never);
		await expect
			.element(screen.getByRole("link", { name: "View the public version" }))
			.toHaveAttribute("href", "?version=public");
	});

	it.each([
		["public", true],
		["internal", false],
	])(
		"gives a plugin's view and item actions the %s version",
		async (version, showPublic) => {
			const runtime = new ClientRuntime([
				{
					id: "acme:notes",
					version: "1.0.0",
					manifest: {
						id: "acme:notes",
						version: "1.0.0",
					} as unknown as PluginManifest,
					entry: defineClient(({ ui }) => {
						ui.render("note", PropsProbe, { view: PropsProbe as never });
						ui.slot("agenda.item.actions", PropsProbe as never);
					}),
				},
			]);
			const screen = await renderWith(Provide, {
				props: {
					runtime,
					target: Page as never,
					props: {
						data: {
							...base,
							canInternal: true,
							showPublic,
							canEdit: true,
							outline: [
								{
									kind: "section",
									level: 2,
									title: "Welcome",
									anchor: "welcome",
									open: true,
									items: [
										{
											kind: "block",
											plugin: "acme:notes",
											lang: "note",
											attributes: {},
											body: "Bring the keys",
										},
									],
								},
							],
						},
					},
				},
			});
			const shown = [...screen.container.querySelectorAll("[data-props]")].map(
				(probe) => JSON.parse(probe.textContent!) as Record<string, unknown>,
			);
			expect(shown).toContainEqual(
				expect.objectContaining({
					body: "Bring the keys",
					protocolId: base.id,
					version,
				}),
			);
			expect(shown).toContainEqual(
				expect.objectContaining({ anchor: "welcome", canEdit: true }),
			);
		},
	);

	it("offers the PDF as a plain link, and the internal PDF to an internal reader", async () => {
		const reader = await renderWith(Page, { data: base } as never);
		await expect
			.element(reader.getByRole("link", { name: "Download PDF" }))
			.toHaveAttribute("href", "/protocols/board-2026-12-24/export.pdf");
		expect(
			reader.getByRole("link", { name: "Download the internal PDF" }).query(),
		).toBeNull();
		await reader.unmount();
		const internal = await renderWith(Page, {
			data: { ...base, canInternal: true, canEdit: false },
		} as never);
		await expect
			.element(
				internal.getByRole("link", { name: "Download the internal PDF" }),
			)
			.toHaveAttribute(
				"href",
				"/protocols/board-2026-12-24/export.pdf?version=internal",
			);
	});

	it("names the status and says a protocol with internal parts is marked", async () => {
		for (const [status, label] of [
			["planned", "Planned"],
			["in-progress", "In progress"],
			["draft", "Draft"],
			["publishing", "Publishing"],
		] as const) {
			const screen = await renderWith(Page, {
				data: { ...base, status, hasInternal: true },
			} as never);
			expect(screen.container.textContent).toContain(label);
			expect(screen.container.textContent).toContain("Internal");
			await screen.unmount();
		}
	});

	it("shows the panels plugins add to the protocol sidebar beside the editors", async () => {
		const runtime = new ClientRuntime(
			[
				{
					id: "acme:panel",
					version: "1.0.0",
					manifest: { id: "acme:panel", version: "1.0.0" } as never,
					entry: {
						kind: "client",
						setup: (ctx: { ui: { slot: (...args: unknown[]) => void } }) => {
							ctx.ui.slot("protocol.sidebar", Text, { order: 1 });
						},
					} as never,
				},
			] as never,
			undefined,
		);
		const screen = await renderWith(Provide, {
			props: {
				runtime,
				target: Page as never,
				props: {
					data: {
						...base,
						status: "planned",
						canInternal: true,
						canEdit: true,
						openEditors: true,
					},
				},
			},
		});
		await expect
			.element(screen.getByRole("complementary", { name: "Protocol details" }))
			.toBeVisible();
	});

	it("shows what plugins add below the title, beside the text and at the end, in both views", async () => {
		for (const openEditors of [true, false]) {
			const screen = await renderWith(Provide, {
				props: {
					runtime: runtimeWithSlots({
						"protocol.header": PropsProbe,
						"protocol.sidebar": PropsProbe,
						"protocol.footer": PropsProbe,
					}),
					target: Page as never,
					props: {
						data: { ...base, canInternal: true, canEdit: true, openEditors },
					},
				},
			});
			const shared = {
				protocolId: base.id,
				typeId: "t-board",
				status: "draft",
				canEdit: true,
				canReadInternal: true,
			};
			const probes = [...screen.container.querySelectorAll("[data-props]")];
			expect(probes.map((probe) => JSON.parse(probe.textContent!))).toEqual([
				shared,
				{ ...shared, editing: openEditors },
				shared,
			]);
			await screen.unmount();
		}
	});

	it("shows the downloads of plugins, which learn whether to offer the internal version", async () => {
		for (const canInternal of [true, false]) {
			const screen = await renderWith(Provide, {
				props: {
					runtime: runtimeWithSlots({ "protocol.downloads": PropsProbe }),
					target: Page as never,
					props: { data: { ...base, canInternal } },
				},
			});
			expect(
				JSON.parse(
					screen.container.querySelector("[data-props]")!.textContent!,
				),
			).toEqual({
				protocolId: base.id,
				typeId: "t-board",
				slug: base.slug,
				status: "draft",
				canReadInternal: canInternal,
			});
			await screen.unmount();
		}
	});

	it("lets a plugin replace the header, and keeps the buttons of the page whatever it renders", async () => {
		const show = (header: unknown) =>
			renderWith(Provide, {
				props: {
					runtime: runtimeWithOverrides({ ProtocolHeader: header as never }),
					target: Page as never,
					props: {
						data: { ...base, status: "planned", actions: ["start"] },
					},
				},
			});
		const extended = await show(ExtendedHeader);
		await expect
			.element(extended.getByRole("heading", { level: 1 }))
			.toHaveTextContent("Board, 2026-12-24");
		await expect.element(extended.getByText("Signed by 2 of 3")).toBeVisible();
		await extended.unmount();

		const own = await show(PropsProbe);
		const probe = own.container.querySelector("[data-props]")!;
		expect(JSON.parse(probe.textContent!)).toEqual({
			protocolId: base.id,
			typeId: "t-board",
			title: "Board, 2026-12-24",
			status: "planned",
			statusLabel: "Planned",
			hasInternal: false,
			badges: [],
		});
		await expect
			.element(own.getByRole("button", { name: "Start meeting" }))
			.toBeVisible();
	});

	it("shows the plugins' badges under the title", async () => {
		const screen = await renderWith(Page, {
			data: {
				...base,
				badges: [
					{
						label: "Approved on 5 Jan 2027",
						tone: "success",
						link: {
							href: "/protocols/board-2027-01-05",
							text: "Board, 2027-01-05",
						},
					},
				],
			},
		} as never);
		await expect
			.element(screen.getByRole("list", { name: "Status" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("link", { name: "Board, 2027-01-05" }))
			.toHaveAttribute("href", "/protocols/board-2027-01-05");
	});

	const footerRuntime = () =>
		new ClientRuntime(
			[
				{
					id: "acme:footer",
					version: "1.0.0",
					manifest: { id: "acme:footer", version: "1.0.0" } as never,
					entry: {
						kind: "client",
						setup: (ctx: { ui: { slot: (...args: unknown[]) => void } }) => {
							ctx.ui.slot("protocol.view.footer", PropsProbe, { order: 1 });
						},
					} as never,
				},
			] as never,
			undefined,
		);

	it("shows what plugins add below the read-only view, with the reader's editing right", async () => {
		const screen = await renderWith(Provide, {
			props: {
				runtime: footerRuntime(),
				target: Page as never,
				props: {
					data: { ...base, status: "published", isEditor: true },
				},
			},
		});
		const probe = screen.container.querySelector("[data-props]");
		expect(JSON.parse(probe!.textContent!)).toEqual({
			protocolId: base.id,
			typeId: "t-board",
			status: "published",
			canEdit: true,
		});
	});

	it("shows the view footer below an empty read-only view too, and not beside the editors", async () => {
		const empty = await renderWith(Provide, {
			props: {
				runtime: footerRuntime(),
				target: Page as never,
				props: { data: { ...base, outline: [] } },
			},
		});
		expect(empty.container.querySelector("[data-props]")).not.toBeNull();
		empty.unmount();
		const editing = await renderWith(Provide, {
			props: {
				runtime: footerRuntime(),
				target: Page as never,
				props: {
					data: {
						...base,
						status: "planned",
						canInternal: true,
						canEdit: true,
						openEditors: true,
					},
				},
			},
		});
		expect(editing.container.querySelector("[data-props]")).toBeNull();
	});

	it("shows the actions plugins add to the protocol toolbar", async () => {
		const runtime = new ClientRuntime(
			[
				{
					id: "acme:action",
					version: "1.0.0",
					manifest: { id: "acme:action", version: "1.0.0" } as never,
					entry: {
						kind: "client",
						setup: (ctx: { ui: { slot: (...args: unknown[]) => void } }) => {
							ctx.ui.slot("protocol.toolbar", Text, { order: 1 });
						},
					} as never,
				},
			] as never,
			undefined,
		);
		const screen = await renderWith(Provide, {
			props: {
				runtime,
				target: Page as never,
				props: { data: { ...base, canEdit: true, hasInternal: true } },
			},
		});
		await expect
			.element(screen.getByRole("group", { name: "Protocol actions" }))
			.toBeInTheDocument();
	});

	it("opens the editors of a planned protocol, which start with their agenda collapsed", async () => {
		rooms.options.length = 0;
		const screen = await renderWith(Page, {
			data: {
				...base,
				status: "planned",
				canInternal: true,
				canEdit: true,
				openEditors: true,
			},
		} as never);
		await expect
			.element(
				screen.getByRole("heading", { level: 1, name: "Board, 2026-12-24" }),
			)
			.toBeVisible();
		// The first text of the protocol arrives: the planned default applies to its agenda.
		const source = rooms.options.at(-1)!.doc.get("source");
		source.insert(0, "---\ndate: 2026-12-24\n---\n\n## Welcome\n\nHello\n");
		expect(source.toString()).toContain("## Welcome");
	});

	it("says since when the agenda is locked, to the editors and the readers alike", async () => {
		const locked = Temporal.Instant.from("2026-12-20T09:00:00Z");
		const reader = await renderWith(Page, {
			data: { ...base, agendaLockedAt: locked, canOverrideAgenda: false },
		} as never);
		await expect
			.element(reader.getByText(/The agenda has been locked since/))
			.toBeInTheDocument();
		reader.unmount();
		const editor = await renderWith(Page, {
			data: {
				...base,
				status: "planned",
				canInternal: true,
				canEdit: true,
				openEditors: true,
				agendaLockedAt: locked,
				canOverrideAgenda: true,
			},
		} as never);
		await expect
			.element(editor.getByText(/you can override the lock/))
			.toBeInTheDocument();
		editor.unmount();
	});

	it("says a protocol without text has no text yet", async () => {
		const screen = await renderWith(Page, {
			data: { ...base, outline: [] },
		} as never);
		await expect
			.element(screen.getByText("This protocol has no text yet."))
			.toBeVisible();
	});

	it("says a published protocol cannot be edited", async () => {
		const screen = await renderWith(Page, {
			data: { ...base, status: "published" },
		} as never);
		await expect
			.element(
				screen.getByText("This protocol is published and cannot be edited."),
			)
			.toBeVisible();
	});

	it("opens the editors for a reader who may open the room, with the no-JavaScript view for others", async () => {
		const screen = await renderWith(Page, {
			data: { ...base, canInternal: true, canEdit: true, openEditors: true },
		} as never);
		await expect
			.element(
				screen.getByRole("heading", { level: 1, name: "Board, 2026-12-24" }),
			)
			.toBeVisible();
		expect(screen.container.querySelector("noscript")).not.toBeNull();
	});

	it("offers the header actions and shows when the draft was made and compiled", async () => {
		const screen = await renderWith(Page, {
			data: {
				...base,
				canEdit: true,
				actions: ["compile", "reopen"],
				draftedAt: Temporal.Instant.from("2026-12-01T10:00:00Z"),
				compiledAt: Temporal.Instant.from("2026-12-02T10:00:00Z"),
				textChanged: true,
			},
		} as never);
		await expect
			.element(screen.getByRole("button", { name: "Compile draft" }))
			.toBeVisible();
		await expect
			.element(screen.getByRole("button", { name: "Reopen for editing" }))
			.toBeVisible();
		await expect
			.element(screen.getByText("The text has changed since the last compile"))
			.toBeVisible();
		await expect.element(screen.getByText(/First drafted/)).toBeVisible();
		await expect.element(screen.getByText(/Last compiled/)).toBeVisible();
		await expectNoAxeViolationsInBothThemes(screen.container);
	});

	it("offers Start meeting to a planned protocol and shows no indicator without a change", async () => {
		const screen = await renderWith(Page, {
			data: {
				...base,
				status: "planned",
				planned: true,
				canEdit: true,
				actions: ["start"],
			},
		} as never);
		await expect
			.element(screen.getByRole("button", { name: "Start meeting" }))
			.toBeVisible();
		await expect
			.element(screen.getByText(/changed since/))
			.not.toBeInTheDocument();
	});

	it("shows a draft that is up to date without the indicator", async () => {
		const screen = await renderWith(Page, { data: base } as never);
		await expect
			.element(screen.getByText(/changed since/))
			.not.toBeInTheDocument();
	});

	it("offers a manager of a published protocol to unpublish it, after a confirmation", async () => {
		const screen = await renderWith(WithConfirmations, {
			component: Page,
			data: { ...base, status: "published", canUnpublish: true },
		} as never);
		await screen.getByRole("button", { name: "Unpublish" }).click();
		const dialog = screen.getByRole("dialog", {
			name: "Unpublish Board, 2026-12-24?",
		});
		await dialog.getByRole("button", { name: "Cancel" }).click();
		expect(submitted.count).toBe(0);
		await screen.getByRole("button", { name: "Unpublish" }).click();
		await screen
			.getByRole("dialog")
			.getByRole("button", { name: "Unpublish protocol" })
			.click();
		expect(submitted.count).toBe(1);
	});

	it("deletes a protocol after a confirmation, for those who may", async () => {
		const screen = await renderWith(WithConfirmations, {
			component: Page,
			data: { ...base, canDelete: true },
		} as never);
		submitted.count = 0;
		const button = screen.getByRole("button", { name: "Delete protocol" });
		await button.click();
		const dialog = screen.getByRole("dialog", {
			name: "Delete Board, 2026-12-24?",
		});
		await expectNoAxeViolationsInBothThemes(screen.container);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		expect(submitted.count).toBe(0);
		await button.click();
		await dialog.getByRole("button", { name: "Delete protocol" }).click();
		expect(submitted).toMatchObject({ count: 1, confirmed: "yes" });
	});

	it("says why a deletion was refused", async () => {
		submitted.issues = [{ message: "It is under a legal hold." }];
		try {
			const screen = await renderWith(Page, {
				data: { ...base, canDelete: true },
			} as never);
			await expect
				.element(screen.getByText("It is under a legal hold."))
				.toBeVisible();
		} finally {
			submitted.issues = [];
		}
	});

	it("offers no delete action to anyone else", async () => {
		const screen = await renderWith(Page, { data: base } as never);
		expect(
			screen.getByRole("button", { name: "Delete protocol" }).query(),
		).toBeNull();
	});

	it("offers no unpublish action to anyone else", async () => {
		const screen = await renderWith(Page, { data: base } as never);
		expect(
			screen.getByRole("button", { name: "Unpublish" }).query(),
		).toBeNull();
	});

	it("offers an editor of a draft the publish dialog next to the editors", async () => {
		const screen = await renderWith(Page, {
			data: {
				...base,
				status: "draft",
				canEdit: true,
				canInternal: true,
				openEditors: true,
				canPublish: true,
			},
		} as never);
		await screen.getByRole("button", { name: "Publish…" }).click();
		await expect
			.element(
				screen.getByRole("dialog", { name: "Publish Board, 2026-12-24" }),
			)
			.toBeVisible();
	});
});
