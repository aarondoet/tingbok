<!--
	The delivery log of one endpoint: the newest deliveries with their event, state, attempts, the
	receiver's last answer and last error. A failed or waiting delivery can be sent again.
-->
<script lang="ts">
	import {
		Badge,
		Form,
		Heading,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
		Button,
		P,
	} from "@tingbok/plugin-sdk/ui";
	import { m } from "#lib/i18n/generated/messages.js";
	import {
		redeliverWebhook,
		webhookDeliveries,
	} from "#lib/remote/webhooks.remote.ts";
	import { DeliveryRef } from "#lib/remote/webhooks.schema.ts";

	let { endpointId }: { endpointId: string } = $props();

	const log = $derived(await webhookDeliveries({ endpointId }));

	const stateLabel = {
		pending: m.webhooks_state_pending,
		delivered: m.webhooks_state_delivered,
		dead: m.webhooks_state_dead,
		vetoed: m.webhooks_state_vetoed,
	} as const;
	const stateColor = {
		pending: "neutral",
		delivered: "success",
		dead: "danger",
		vetoed: "neutral",
	} as const;
</script>

<Heading level={2}>{m.webhooks_log_heading()}</Heading>
<Table>
	<TableCaption class="sr-only">{m.webhooks_log_caption()}</TableCaption>
	<TableHead>
		<TableRow>
			<TableHeaderCell>{m.webhooks_log_column_time()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_log_column_event()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_log_column_state()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_log_column_attempts()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_log_column_answer()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_log_column_error()}</TableHeaderCell>
			<TableHeaderCell>{m.webhooks_column_actions()}</TableHeaderCell>
		</TableRow>
	</TableHead>
	<TableBody>
		{#each log as delivery (delivery.id)}
			{const again = $derived(redeliverWebhook.for(delivery.id))}
			<TableRow>
				<TableCell>{m.api_keys_time({ at: delivery.createdAt })}</TableCell>
				<TableCell><code>{delivery.type}</code></TableCell>
				<TableCell>
					<Badge color={stateColor[delivery.state]}>
						{stateLabel[delivery.state]()}
					</Badge>
				</TableCell>
				<TableCell>{delivery.attempts}</TableCell>
				<TableCell>{delivery.lastStatus ?? "—"}</TableCell>
				<TableCell>{delivery.lastError ?? "—"}</TableCell>
				<TableCell>
					{#if delivery.state === "dead" || delivery.state === "vetoed"}
						<Form form={again.preflight(DeliveryRef)}>
							<input {...again.fields.endpointId.as("hidden", endpointId)} />
							<input {...again.fields.deliveryId.as("hidden", delivery.id)} />
							<Button>{m.webhooks_redeliver()}</Button>
						</Form>
					{/if}
					{#if again.result}
						<P role="status">
							{again.result.queued
								? m.webhooks_redelivered()
								: m.webhooks_redeliver_refused()}
						</P>
					{/if}
				</TableCell>
			</TableRow>
		{:else}
			<TableRow>
				<TableCell colspan={7}>{m.webhooks_log_none()}</TableCell>
			</TableRow>
		{/each}
	</TableBody>
</Table>
