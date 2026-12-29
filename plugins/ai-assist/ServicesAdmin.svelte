<!-- The administration of the AI services: the list, a test of each and the form. Needs JavaScript. -->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		ConfirmDialog,
		Heading,
		NoScriptNotice,
		P,
		Table,
		TableBody,
		TableCaption,
		TableCell,
		TableHead,
		TableHeaderCell,
		TableRow,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount, tick } from "svelte";
	import { m } from "./i18n.gen.js";
	import { errorText } from "./labels.ts";
	import ServiceForm from "./ServiceForm.svelte";

	const actions = usePluginActions("tingbok:ai-assist");
	type Service = Awaited<ReturnType<typeof actions.services>>[number];

	let services = $state.raw<Service[]>([]);
	let phase = $state<"loading" | "failed" | "ready">();
	/** The open form, for a new service or a stored one. */
	let form = $state.raw<{ service?: Service }>();
	let removing = $state.raw<Service>();
	let testing = $state("");
	let notice = $state("");
	let problem = $state("");
	let page = $state<HTMLElement>();

	/** Keeps the keyboard where the work goes on when the focused control disappears. */
	const focus = async (selector: string) => {
		await tick();
		page!.querySelector<HTMLElement>(selector)!.focus();
	};
	const load = async () => {
		services = await actions.services({});
	};

	onMount(async () => {
		phase = "loading";
		phase = await load().then(
			() => "ready" as const,
			() => "failed" as const,
		);
	});

	/** Does something, says what came of it and shows how it is afterwards. */
	async function run(work: () => Promise<{ done?: string; problem?: string }>) {
		notice = "";
		problem = "";
		try {
			const answer = await work();
			await load();
			notice = answer.done ?? "";
			problem = answer.problem ?? "";
		} catch {
			problem = m.action_failed();
		}
	}

	function open(service?: Service) {
		notice = "";
		problem = "";
		form = service === undefined ? {} : { service };
		return focus("form input");
	}
	function close() {
		form = undefined;
		return focus("[data-add-service]");
	}
	async function saved() {
		await run(async () => ({ done: m.service_saved() }));
		await close();
	}
	async function remove(service: Service) {
		removing = undefined;
		await run(async () =>
			(await actions.removeService({ id: service.id })).removed
				? { done: m.service_removed() }
				: { problem: m.action_failed() },
		);
		// A form for another service stays open with what was typed.
		if (form?.service?.id === service.id) form = undefined;
		await focus(form === undefined ? "[data-add-service]" : "form input");
	}
	async function test({ id, name }: Service) {
		testing = m.service_testing({ name });
		await run(async () => {
			const { problem: code } = await actions.testService({ id });
			return code === undefined
				? { done: m.service_works({ name }) }
				: { problem: m.service_broken({ name, reason: errorText(code) }) };
		});
		testing = "";
	}
</script>

<NoScriptNotice />

{#if phase === "loading"}
	<P role="status">{m.services_loading()}</P>
{:else if phase === "failed"}
	<Alert kind="danger"><p role="alert">{m.services_failed()}</p></Alert>
{:else if phase === "ready"}
	<section class="space-y-2" aria-labelledby="ai-services" bind:this={page}>
		<Heading level={2} id="ai-services">{m.services_title()}</Heading>
		<P>{m.services_intro()}</P>
		<div aria-live="polite">
			{#if testing !== ""}<P>{testing}</P>{/if}
			{#if notice !== ""}<P>{notice}</P>{/if}
		</div>
		{#if problem !== ""}
			<Alert kind="danger"><p role="alert">{problem}</p></Alert>
		{/if}
		{#if services.length === 0}
			<P>{m.services_empty()}</P>
		{:else}
			<Table>
				<TableCaption class="sr-only">{m.services_title()}</TableCaption>
				<TableHead>
					<TableRow>
						<TableHeaderCell scope="col">{m.column_name()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_text()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_speech()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_internal()}</TableHeaderCell>
						<TableHeaderCell scope="col">{m.column_actions()}</TableHeaderCell>
					</TableRow>
				</TableHead>
				<TableBody>
					{#each services as service (service.id)}
						{const name = $derived({ name: service.name })}
						<TableRow>
							<TableHeaderCell scope="row">{service.name}</TableHeaderCell>
							<TableCell>{service.textModel || m.none()}</TableCell>
							<TableCell>{service.speechModel || m.none()}</TableCell>
							<TableCell>
								{service.allowsInternal ? m.yes() : m.no()}
							</TableCell>
							<TableCell>
								<div class="flex flex-wrap gap-1">
									<Button
										color="secondary"
										aria-label={m.service_edit(name)}
										onclick={() => open(service)}
									>
										{m.edit()}
									</Button>
									<Button
										color="secondary"
										aria-label={m.service_test(name)}
										disabled={testing !== ""}
										onclick={() => test(service)}
									>
										{m.test()}
									</Button>
									<Button
										color="secondary"
										aria-label={m.service_remove(name)}
										onclick={() => (removing = service)}
									>
										{m.remove()}
									</Button>
								</div>
							</TableCell>
						</TableRow>
					{/each}
				</TableBody>
			</Table>
		{/if}
		{#if form === undefined}
			<Button data-add-service onclick={() => open()}>{m.service_add()}</Button>
		{:else}
			{#key form}
				<ServiceForm service={form.service} oncancel={close} onsaved={saved} />
			{/key}
		{/if}
	</section>
{/if}

{#if removing !== undefined}
	{const service = $derived(removing)}
	<ConfirmDialog
		title={m.remove_title({ name: service.name })}
		confirmLabel={m.remove_confirm()}
		danger
		onconfirm={() => remove(service)}
		onabort={() => (removing = undefined)}
	>
		<P>{m.remove_text()}</P>
	</ConfirmDialog>
{/if}
