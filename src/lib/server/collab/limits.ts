/**
 * The limits of the collaboration server (SPEC §6.6). They are code constants, not settings
 * (decided 2026-12-10). Tests inject other values through `createCollabServer`.
 */
/** The limits, as numbers (tests override some of them). */
export type CollabLimits = {
	maxUpdateBytes: number;
	maxRoomBytes: number;
	messagesPerSecond: number;
	userBudget: { limit: number; windowSeconds: number };
	awarenessPerSecond: number;
	maxAwarenessBytes: number;
	heartbeatSeconds: number;
};

export const COLLAB_LIMITS: CollabLimits = {
	/** The largest update a client may send, in bytes (its encoded Yjs update). */
	maxUpdateBytes: 1024 * 1024,
	/**
	 * The largest room, in bytes: the state of the replica, counted as the loaded state plus every
	 * update applied since (an upper bound, since Yjs merges updates).
	 */
	maxRoomBytes: 16 * 1024 * 1024,
	/** Messages per second from one connection (local flow control). */
	messagesPerSecond: 50,
	/** Messages per user in a coarse window, counted in the database (shared by all instances). */
	userBudget: { limit: 3000, windowSeconds: 60 },
	/** Awareness messages forwarded per second from one connection. */
	awarenessPerSecond: 2,
	/**
	 * The largest awareness update, in bytes. It travels on the bus as base64 text, which the bus
	 * payload limit of 7000 bytes must hold with its prefix.
	 */
	maxAwarenessBytes: 4096,
	/** How often each connection is checked for liveness and for its groups (SPEC §6.6). */
	heartbeatSeconds: 10,
};
