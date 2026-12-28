/* What the component tests of this plugin share: todos, places and changes as the server answers them. */
import type { TodoDto } from "./dto.ts";
import type { ChangeDto, PlaceDto } from "./server.ts";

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

/** What `get` answers. */
export const detail = (
	over: {
		todo?: TodoDto;
		places?: PlaceDto[];
		changes?: ChangeDto[];
		people?: boolean;
	} = {},
) => ({ places: [], changes: [], people: true, ...over });
