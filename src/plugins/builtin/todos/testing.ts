/* What the component tests of this plugin share: todos and places as the server answers them. */
import type { PlaceDto, TodoDto } from "./server.ts";

export const todoDto = (over: Partial<TodoDto> = {}): TodoDto => ({
	id: "T-1",
	typeId: "board",
	typeName: "Board",
	status: "open",
	assignees: [],
	tags: [],
	body: "Paint the shed",
	draft: false,
	createdOn: "2026-03-02",
	protocols: 1,
	...over,
});

export const placeDto = (over: Partial<PlaceDto> = {}): PlaceDto => ({
	protocolId: "p-1",
	slug: "board-1",
	title: "Board meeting",
	typeName: "Board",
	date: "2026-03-02",
	draft: false,
	kind: "occurrence",
	internal: false,
	...over,
});
