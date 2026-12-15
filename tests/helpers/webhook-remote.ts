/*
 * The webhook remote functions as the page sees them in component tests: the endpoint list, the
 * event choices, the forms and their results. Each test sets the state it needs and clears it after.
 */
export type MockEndpoint = {
	id: string;
	url: string;
	events: string[];
	enabled: boolean;
	pendingCount: number;
	deadCount: number;
};

export const remote = {
	endpoints: [] as unknown[],
	choices: ["protocol.created", "agenda.locked"] as string[],
	deliveries: {} as Record<string, unknown[]>,
	created: undefined as { id: string; secret: string } | undefined,
	rotated: undefined as string | undefined,
	saved: {} as Record<string, { saved: true } | undefined>,
	redelivered: {} as Record<string, { queued: boolean } | undefined>,
	issues: {} as Record<string, { message: string }[]>,
	calls: [] as string[],
};

/** The fields a form of the webhook page has, each with `as(type, value)` and its issues. */
const fieldsOf = () => ({
	...Object.fromEntries(
		["url", "events", "enabled", "endpointId", "deliveryId"].map((name) => [
			name,
			{
				// A single checkbox takes its ticked state as the value argument; a choice of a list as the
				// third argument.
				as: (type: string, value?: unknown, checked?: boolean) => {
					if (name === "enabled") return { name, type, checked: value };
					return { name, type, value, checked };
				},
				issues: () => remote.issues[name],
			},
		]),
	),
	// As SvelteKit: no issues at all is undefined, not an empty list.
	allIssues: () => {
		const issues = Object.values(remote.issues).flat();
		return issues.length > 0 ? issues : undefined;
	},
});

/** A form as SvelteKit's remote forms look to the page, with the given form-level extras. */
export function formLike(extra: object = {}) {
	return {
		method: "POST",
		action: "?/remote=webhooks",
		pending: 0,
		fields: fieldsOf(),
		allIssues: () => [],
		preflight(this: unknown) {
			return this;
		},
		enhance: (callback: (instance: unknown) => unknown) => ({
			method: "POST",
			action: "?/remote=webhooks",
			onsubmit: (event: SubmitEvent) => {
				event.preventDefault();
				void callback({
					element: event.currentTarget,
					submit: () =>
						Object.assign(Promise.resolve(true), { updates: () => {} }),
				});
			},
		}),
		...extra,
	};
}

/** A form that runs `onSubmit` once the page's confirmation (if any) has answered. */
export function confirmedForm(name: string, id: string, extra: object = {}) {
	return formLike({
		result: undefined,
		enhance: (callback: (instance: unknown) => unknown) => ({
			method: "POST",
			action: `?/remote=${name}`,
			onsubmit: (event: SubmitEvent) => {
				event.preventDefault();
				void callback({
					element: event.currentTarget,
					submit: () => {
						remote.calls.push(`${name}:${id}`);
						return Object.assign(Promise.resolve(true), { updates: () => {} });
					},
				});
			},
		}),
		...extra,
	});
}

export const webhookRemote = {
	webhookEndpoints: () => Promise.resolve(remote.endpoints),
	webhookEventChoices: () => Promise.resolve(remote.choices),
	webhookDeliveries: ({ endpointId }: { endpointId: string }) =>
		Promise.resolve(remote.deliveries[endpointId] ?? []),
	createWebhook: Object.defineProperty(formLike(), "result", {
		get: () => remote.created,
	}),
	updateWebhook: {
		...formLike(),
		for: (id: string) =>
			formLike({
				get result() {
					return remote.saved[id];
				},
			}),
	},
	rotateWebhookSecret: Object.defineProperty(
		{
			...formLike(),
			for: (id: string) => confirmedForm("rotate", id),
		},
		"result",
		{ get: () => remote.rotated },
	),
	deleteWebhook: {
		...formLike(),
		for: (id: string) => confirmedForm("delete", id),
	},
	redeliverWebhook: {
		...formLike(),
		for: (id: string) =>
			formLike({
				get result() {
					return remote.redelivered[id];
				},
				enhance: (callback: (instance: unknown) => unknown) => ({
					method: "POST",
					action: "?/remote=redeliver",
					onsubmit: (event: SubmitEvent) => {
						event.preventDefault();
						void callback({
							element: event.currentTarget,
							submit: () => {
								remote.calls.push(`redeliver:${id}`);
								return Object.assign(Promise.resolve(true), {
									updates: () => {},
								});
							},
						});
					},
				}),
			}),
	},
};
