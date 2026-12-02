// Types for adapter-node's build output, which server/index.ts imports.
declare module "*/build/handler.js" {
	import type { IncomingMessage, ServerResponse } from "node:http";
	export const handler: (
		req: IncomingMessage,
		res: ServerResponse,
		next: () => void,
	) => void;
}
