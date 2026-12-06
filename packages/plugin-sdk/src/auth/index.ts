/** Authentication helpers available to a plugin through `ctx.auth`. */
export interface Auth {
	/** Reads a user's saved language for mail and other user-addressed output. */
	localeOf(userId: string): Promise<string>;
}
