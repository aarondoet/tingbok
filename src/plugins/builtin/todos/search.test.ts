import { describe, expect, it, vi } from "vitest";
import { sampleMessages } from "../../../../tests/helpers/plugin-samples.ts";
import en from "./messages/en.json" with { type: "json" };
import {
	firstLine,
	loadTodoRows,
	type AppearanceRow,
	TODO_KIND,
	todoEntries,
	todoKind,
	todoSource,
	type TodoRow,
} from "./search.ts";

vi.mock("./i18n.gen.js", () =>
	sampleMessages("plugin_builtin_todos_", Object.keys(en)),
);

const plain = (markdown: string) => markdown;

function todoRow(overrides: Partial<TodoRow> = {}): TodoRow {
	return {
		id: "T-1",
		typeId: "type-a",
		createdOn: "2026-02-01",
		draft: false,
		status: "open",
		due: null,
		assignees: ["anna"],
		tags: ["print"],
		waiting: null,
		body: "Get a quote.",
		access: "public",
		shown: {
			status: "open",
			assignees: ["anna"],
			tags: ["print"],
			body: "Get a quote.",
		},
		...overrides,
	};
}

const publicPlace: AppearanceRow = { access: "public", typeId: "type-a" };
const internalPlace: AppearanceRow = { access: "internal", typeId: "type-b" };

describe("todoKind", () => {
	it("offers the assignees facet only while the people plugin is on", () => {
		const withPeople = todoKind(true);
		const without = todoKind(false);
		expect(withPeople.id).toBe(TODO_KIND);
		expect(withPeople.facets.map((facet) => facet.key)).toEqual([
			"status",
			"assignees",
			"tags",
			"due",
			"draft",
		]);
		expect(without.facets.map((facet) => facet.key)).toEqual([
			"status",
			"tags",
			"due",
			"draft",
		]);
	});
});

describe("firstLine", () => {
	it("returns the trimmed first line and cuts it to the title's length", () => {
		expect(firstLine("  Get a quote \nsecond")).toBe("Get a quote");
		expect(firstLine("")).toBe("");
		expect(firstLine("y".repeat(300))).toHaveLength(120);
	});
});

describe("todoEntries", () => {
	it("writes no entry for a todo that no place shows", () => {
		expect(
			todoEntries(todoRow(), [], { peopleOn: true, plainText: plain }),
		).toEqual({});
	});

	it("writes a public entry with status, assignees, tags and due date when the latest occurrence is public", () => {
		const { shown } = todoRow();
		const result = todoEntries(
			todoRow({ due: "2026-05-01", shown: { ...shown, due: "2026-04-10" } }),
			[publicPlace],
			{ peopleOn: true, plainText: plain },
		);
		expect(result.internal).toBeUndefined();
		expect(result.public).toMatchObject({
			sourceKey: todoSource("T-1"),
			kind: TODO_KIND,
			access: "public",
			audience: { typeIds: ["type-a"] },
			title: "T-1 Get a quote.",
			body: "Get a quote.",
			url: "/x/builtin/todos/T-1",
			badges: [],
		});
		expect(result.public?.facets).toMatchObject({
			status: "open",
			assignees: ["anna"],
			tags: ["print"],
			draft: false,
		});
		expect(result.public?.date?.toString()).toBe("2026-04-10");
	});

	it("leaves assignees out of the facets while the people plugin is off", () => {
		const result = todoEntries(todoRow(), [publicPlace], {
			peopleOn: false,
			plainText: plain,
		});
		expect(result.public?.facets).not.toHaveProperty("assignees");
	});

	it("dates a todo without a due date by its creation date", () => {
		const result = todoEntries(todoRow(), [publicPlace], {
			peopleOn: true,
			plainText: plain,
		});
		expect(result.public?.date?.toString()).toBe("2026-02-01");
	});

	it("keeps the text and status of an internal latest occurrence out of the public entry", () => {
		const result = todoEntries(
			todoRow({ access: "internal", status: "waiting" }),
			[publicPlace, internalPlace],
			{ peopleOn: true, plainText: plain },
		);
		expect(result.public).toMatchObject({ body: "", title: "T-1" });
		expect(result.public?.date).toBeUndefined();
		expect(result.public?.facets).toEqual({ draft: false });
		expect(result.internal).toBeDefined();
	});

	it("writes an internal entry with the waiting note and a draft badge", () => {
		const result = todoEntries(
			todoRow({ draft: true, waiting: "Supplier answer", access: "internal" }),
			[internalPlace],
			{ peopleOn: true, plainText: plain },
		);
		expect(result.public).toBeUndefined();
		expect(result.internal).toMatchObject({
			access: "internal",
			audience: { typeIds: ["type-b"] },
			body: "Get a quote.\nSupplier answer",
			badges: [expect.objectContaining({ icon: "square-pen" })],
		});
	});

	it("writes an internal entry without a waiting note as its body text alone", () => {
		const result = todoEntries(
			todoRow({ access: "internal" }),
			[internalPlace],
			{
				peopleOn: false,
				plainText: plain,
			},
		);
		expect(result.internal?.body).toBe("Get a quote.");
	});
});

describe("loadTodoRows", () => {
	it("returns empty maps without reading the database when no ids are given", async () => {
		const db = {
			select: () => {
				throw new Error("the database must not be read");
			},
		} as never;
		const rows = await loadTodoRows(db, []);
		expect(rows.todos.size).toBe(0);
		expect(rows.appearances.size).toBe(0);
	});
});
