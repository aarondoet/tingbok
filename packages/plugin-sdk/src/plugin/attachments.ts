/*
 * The attachments of protocols (`ctx.attachments`): files that belong to a protocol, which its text can show or
 * link to. Every call runs for whoever the plugin's code acts for.
 */

/** An attachment of a protocol. An `internal` one is only for readers of the internal text. */
export interface AttachmentInfo {
	id: string;
	/** The file name, unique in its protocol ignoring case. The text refers to the attachment by it. */
	name: string;
	access: "public" | "internal";
	/** The media type, such as `application/pdf`. */
	mime: string;
	/** The size in bytes. */
	size: number;
}

/** What `ctx.attachments.add` stores. */
export interface NewAttachment {
	protocolId: string;
	name: string;
	access: "public" | "internal";
	mime: string;
	/** The bytes, or a stream of them, such as `file.stream()` of a form or the body of a response. */
	body: Uint8Array | AsyncIterable<Uint8Array>;
	/** Takes `name-2.ext` and so on when the name is taken, instead of refusing. */
	renameIfTaken?: boolean;
}

/** `ctx.attachments`: the files of protocols. */
export interface Attachments {
	/**
	 * The attachments of a protocol by name. A caller who may not read internal text gets the public ones, and one
	 * who may not read the protocol gets none.
	 */
	list(protocolId: string): Promise<AttachmentInfo[]>;
	/**
	 * An attachment with its content as a stream, which goes into a `Response` as it is. Read it to its end or
	 * cancel it. `undefined` when there is none, or when the caller may not download it.
	 */
	read(
		protocolId: string,
		attachmentId: string,
	): Promise<
		(AttachmentInfo & { body: ReadableStream<Uint8Array> }) | undefined
	>;
	/**
	 * Adds an attachment and answers with it, under the name it got. The admin's limits for size and types hold for
	 * plugins too, and the `attachment.upload` hook runs. A published protocol takes none. A user needs
	 * `core:attachment.upload`.
	 */
	add(input: NewAttachment): Promise<AttachmentInfo>;
	/**
	 * Removes an attachment; `false` when the protocol has none with this id. A published protocol keeps its
	 * attachments. A user needs `core:attachment.upload`.
	 */
	remove(protocolId: string, attachmentId: string): Promise<boolean>;
}
