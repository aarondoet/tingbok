/*
 * Which of this client's own changes the server has committed (the connection UX of P5-10).
 *
 * Every change of this client has the client's own clock in the document: a number that only grows
 * with the client's edits. The server acknowledges each stored message in the order it was sent
 * (acks follow the client's messages, one connection at a time). The tracker turns those answers
 * into one number, the clock the server is known to have, so that "unsaved" is simply "the local
 * clock is ahead of that number".
 *
 * Two kinds of message count. A handshake answer (the reply to the server's state vector) carries
 * everything the server lacks, so once it is acknowledged the server has all of this client's
 * changes up to the clock at which it was made. An update carries only the change it was made for,
 * so it proves more than that only when the handshake answer of its connection went first and no
 * refusal happened on the connection since: a refused message leaves a gap that only a later
 * handshake answer can close.
 */
import * as Y from "@y/y";

export type SentKind = "handshake" | "update";

type Pending = {
	readonly kind: SentKind;
	/** The client's clock once the message was made. */
	readonly clock: number;
	/** A handshake answer was sent earlier on this connection. */
	readonly afterHandshake: boolean;
};

export class SaveTracker {
	readonly #doc: Y.Doc;
	readonly #onChange: (() => void) | undefined;
	/** The client's clock that the server has committed. */
	#confirmed = 0;
	/** The messages of this connection that wait for an answer, in the order they were sent. */
	#pending: Pending[] = [];
	#handshaken = false;
	/** A message of this connection was refused: only a later handshake answer closes the gap. */
	#gap = false;

	constructor(doc: Y.Doc, onChange?: () => void) {
		this.#doc = doc;
		this.#onChange = onChange;
	}

	/** This client's clock in the document: its changes so far. */
	get clock(): number {
		return (
			Y.decodeStateVector(Y.encodeStateVector(this.#doc)).get(
				this.#doc.clientID,
			) ?? 0
		);
	}

	/** True while a change of this client is not committed by the server. */
	get unsaved(): boolean {
		return this.clock > this.#confirmed;
	}

	/** A new connection: its messages are the only ones awaiting an answer, and it starts with no gap. */
	reset(): void {
		this.#pending = [];
		this.#handshaken = false;
		this.#gap = false;
	}

	/** A message that the server answers with an ack or a refusal was sent. */
	sent(kind: SentKind): void {
		this.#pending.push({
			kind,
			clock: this.clock,
			afterHandshake: this.#handshaken,
		});
		if (kind === "handshake") this.#handshaken = true;
		this.#changed();
	}

	/** The server has everything this client has: nothing had to be sent for the handshake. */
	upToDate(): void {
		this.#confirmed = Math.max(this.#confirmed, this.clock);
		this.#gap = false;
		this.#handshaken = true;
		this.#changed();
	}

	/** The server committed the oldest message that waited for an answer. */
	acked(): void {
		const entry = this.#pending.shift();
		if (entry === undefined) return;
		if (entry.kind === "handshake") {
			this.#gap = false;
			this.#confirm(entry.clock);
		} else if (entry.afterHandshake && !this.#gap) {
			this.#confirm(entry.clock);
		}
		this.#changed();
	}

	/** The server refused the oldest message that waited for an answer. */
	refused(): void {
		if (this.#pending.shift() === undefined) return;
		this.#gap = true;
		this.#changed();
	}

	#confirm(clock: number): void {
		this.#confirmed = Math.max(this.#confirmed, clock);
	}

	#changed(): void {
		this.#onChange?.();
	}
}
