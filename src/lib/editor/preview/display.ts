/*
 * What the preview, the read-only pages and the PDF do to a parsed protocol before they render it:
 *
 * 1. The plugins' transforms run (`transforms.ts`).
 * 2. A reference `[[ID]]` becomes what the plugin that owns the ID's namespace shows for it
 *    (`Identity.resolve`). Without an answer it stays as written.
 * 3. A task line starts with its status: the label and the icon of the status registry.
 *
 * All of it happens on a copy, which is only rendered. Pure: the messages are the only global.
 */
import type {
	List,
	ListItem,
	Nodes,
	Paragraph,
	Root,
	RootContent,
} from "mdast";
import type { Context, SyntaxNode, SyntaxRoot } from "@tingbok/plugin-sdk";
import { m } from "#lib/i18n/generated/messages.js";
import type { SyntaxRegistry } from "#lib/syntax/registry.ts";
import type { StatusEntry } from "#lib/syntax/taskline.ts";
import {
	logSyntaxFailure,
	type ReportSyntaxFailure,
	transformed,
} from "#lib/syntax/transforms.ts";

/** Prepares a tree for its reader. The given tree is not changed. */
export type Display = (tree: Root) => Root;

/** The type of the node that shows a task's status. */
export const STATUS_NODE = "taskStatus";

export interface StatusNode {
	readonly type: typeof STATUS_NODE;
	readonly value: string;
	readonly icon?: string;
}

export interface DisplayContext extends Context {
	/**
	 * Whether the reader is in the app. For others (the public page, the PDF) a reference that leads into the
	 * app shows its text without the link: they may have no account to open it with.
	 */
	readonly inApp: boolean;
}

/** How core's statuses are shown. */
const CORE: Readonly<
	Record<string, { label: typeof m.task_status_open; icon: string }>
> = {
	open: { label: m.task_status_open, icon: "square" },
	"in-progress": { label: m.task_status_in_progress, icon: "square-half" },
	waiting: { label: m.task_status_waiting, icon: "clock" },
	resolved: { label: m.task_status_resolved, icon: "square-check" },
	cancelled: { label: m.task_status_cancelled, icon: "square-x" },
};

/** The node of a status; an identifier no running plugin knows is shown as it is written. */
function statusNode(
	status: string,
	entries: readonly StatusEntry[],
	locale: string,
): StatusNode {
	const core = CORE[status];
	const entry = entries.find((candidate) => candidate.status === status);
	const label = core?.label ?? entry?.label;
	const icon = core?.icon ?? entry?.icon;
	return {
		type: STATUS_NODE,
		value:
			label === undefined
				? status
				: (label as typeof m.task_status_open)({}, { locale }),
		...(icon === undefined ? {} : { icon }),
	};
}

/** The nodes without their links into the app: a link's content stands for it. */
function withoutAppLinks(nodes: readonly SyntaxNode[]): SyntaxNode[] {
	return nodes.flatMap((node) => {
		const children =
			node.children === undefined ? undefined : withoutAppLinks(node.children);
		const inApp = node.type === "link" && /^\/(?![/\\])/.test(String(node.url));
		if (inApp) return children ?? [];
		return [children === undefined ? node : { ...node, children }];
	});
}

/** Builds the display of a registry's syntax for one reader. */
export function displayOf(
	registry: SyntaxRegistry,
	{ inApp, ...context }: DisplayContext,
	report: ReportSyntaxFailure = logSyntaxFailure,
): Display {
	const owners = new Map(
		registry.registrations.flatMap(
			({ pluginId, contribution: { identity } }) =>
				identity?.resolve === undefined || identity.attach !== undefined
					? []
					: [[identity.namespace, { pluginId, identity }] as const],
		),
	);

	/** What the owner of the reference's namespace shows for it, or the reference itself. */
	function resolved(node: Nodes & { target: string }): Nodes[] {
		const owner = owners.get(node.target.split("-", 1)[0]!);
		if (owner === undefined) return [node];
		try {
			const answer = owner.identity.resolve!(node.target, { ...context });
			if (answer === undefined) return [node];
			return (inApp ? [answer] : withoutAppLinks([answer])) as never;
		} catch (error) {
			report(owner.pluginId, error);
			return [node];
		}
	}

	/** A task line with its status before the text of its first paragraph. */
	function withStatus(item: ListItem, status: string): ListItem {
		const [first, ...rest] = item.children;
		const mark = [
			statusNode(status, registry.statuses, context.locale),
			{ type: "text", value: " " },
		] as unknown as Paragraph["children"];
		const lead: Paragraph =
			first?.type === "paragraph"
				? { ...first, children: [...mark, ...first.children] }
				: { type: "paragraph", children: mark };
		return {
			...item,
			children: [lead, ...(first?.type === "paragraph" ? rest : item.children)],
		};
	}

	function shown(node: Nodes): Nodes[] {
		if (node.type === "wikiLink") return resolved(node);
		if (!("children" in node)) return [node];
		const copy = {
			...node,
			children: (node.children as Nodes[]).flatMap(shown),
		} as List | ListItem;
		return [
			copy.type === "listItem" && copy.status !== undefined
				? withStatus(copy, copy.status)
				: copy,
		];
	}

	return (tree) => {
		const prepared = transformed(
			tree as unknown as SyntaxRoot,
			registry,
			context,
			report,
		) as unknown as Root;
		return {
			...prepared,
			children: prepared.children.flatMap(shown) as RootContent[],
		};
	};
}
