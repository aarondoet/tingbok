/** The limits of the live channel (ADR 0086). They are code constants, not settings; tests inject other values. */
export type LiveLimits = {
	maxFrameBytes: number;
	topicsPerConnection: number;
	messagesPerSecond: number;
	connectionsPerUser: { limit: number; windowSeconds: number };
	connectionsPerAddress: { limit: number; windowSeconds: number };
	allowTimeoutMs: number;
	checksAtOnce: number;
	heartbeatSeconds: number;
};

export const LIVE_LIMITS: LiveLimits = {
	/** The largest message of a client: a topic with its params, which are 1000 characters at most. */
	maxFrameBytes: 8 * 1024,
	/** The topics one page may listen to. */
	topicsPerConnection: 30,
	/** Messages per second from one connection (local flow control). */
	messagesPerSecond: 50,
	/** New connections of a user in a coarse window, counted in the database (shared by all instances). */
	connectionsPerUser: { limit: 60, windowSeconds: 60 },
	/** The same for visitors who are not signed in, by address: a whole office may share one. */
	connectionsPerAddress: { limit: 300, windowSeconds: 60 },
	/** How long a plugin may take to say whether somebody may listen. */
	allowTimeoutMs: 5_000,
	/** How many readers of one topic are checked at the same time, so that one change does not take every database connection. */
	checksAtOnce: 10,
	/** How often each connection is checked for liveness and for its session. */
	heartbeatSeconds: 30,
};
