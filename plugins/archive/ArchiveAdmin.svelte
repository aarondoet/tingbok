<!--
	The administration of the archive: the targets, a test of each, and the files that wait or failed. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Temporal } from "@tingbok/plugin-sdk/time";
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
	import { errorText, kindText, stateText, versionText } from "./labels.ts";
	import TargetForm from "./TargetForm.svelte";

	const actions = usePluginActions("tingbok:archive");
	type Target = Awaited<ReturnType<typeof actions.targets>>[number];

	let targets = $state.raw<Target[]>([]);
	let files = $state.raw<Awaited<ReturnType<typeof actions.unsent>>>([]);
	let phase = $state<"loading" | "failed" | "ready">();
	/** The open form, for a new target or a stored one. */
	let form = $state.raw<{ target?: Target }>();
	let removing = $state.raw<Target>();
	let notice = $state("");
	let problem = $state("");
	let page = $state<HTMLElement>();

	/** Keeps the keyboard where the work goes on when the focused control disappears. */
	const focus = async (selector: string) => {
		await tick();
		page!.querySelector<HTMLElement>(selector)!.focus();
	};

	async function load() {
		[targets, files] = await Promise.all([
			actions.targets({}),
			actions.unsent({}),
		]);
	}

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

	function open(target?: Target) {
		notice = "";
		problem = "";
		form = target === undefined ? {} : { target };
		return focus("form input");
	}
	function close() {
		form = undefined;
		return focus("[data-add-target]");
	}
	async function saved() {
		await run(async () => ({ done: m.target_saved() }));
		await close();
	}
	async function remove(target: Target) {
		removing = undefined;
		await run(async () =>
			(await actions.removeTarget({ id: target.id })).removed
				? { done: m.target_removed() }
				: { problem: m.action_failed() },
		);
		// A form for another target stays open with what was typed.
		if (form?.target?.id === target.id) form = undefined;
		await focus(form === undefined ? "[data-add-target]" : "form input");
	}
	const test = ({ id, name }: Target) =>
		run(async () => {
			const { problem: code } = await actions.testTarget({ id });
			return code === undefined
				? { done: m.target_works({ name }) }
				: { problem: m.target_broken({ name, reason: errorText(code) }) };
		});
	async function retry({ id }: Target) {
		await run(async () => {
			const { queued } = await actions.retry({ id });
			return { done: m.retry_done({ count: queued }) };
		});
		await focus("[data-refresh]");
	}
</script>

<NoScriptNotice />

{#if phase === "loading"}
	<P role="status">{m.targets_loading()}</P>
{:else if phase === "failed"}
	<Alert kind="danger"><p role="alert">{m.targets_failed()}</p></Alert>
{:else if phase === "ready"}
	<section class="space-y-4" aria-labelledby="archive-targets" bind:this={page}>
		<div class="space-y-2">
			<Heading level={2} id="archive-targets">{m.targets_title()}</Heading>
			<P>{m.targets_intro()}</P>
			<div aria-live="polite">
				{#if notice !== ""}<P>{notice}</P>{/if}
			</div>
			{#if problem !== ""}
				<Alert kind="danger"><p role="alert">{problem}</p></Alert>
			{/if}
			{#if targets.length === 0}
				<P>{m.targets_empty()}</P>
			{:else}
				<Table>
					<TableCaption class="sr-only">{m.targets_title()}</TableCaption>
					<TableHead>
						<TableRow>
							<TableHeaderCell scope="col">{m.column_name()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.column_kind()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.column_file()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.column_state()}</TableHeaderCell>
							<TableHeaderCell scope="col">
								{m.column_actions()}
							</TableHeaderCell>
						</TableRow>
					</TableHead>
					<TableBody>
						{#each targets as target (target.id)}
							{const name = $derived({ name: target.name })}
							<TableRow>
								<TableHeaderCell scope="row">{target.name}</TableHeaderCell>
								<TableCell>{kindText(target.kind)}</TableCell>
								<TableCell>{versionText(target.version)}</TableCell>
								<TableCell>
									{m.target_counts({
										waiting: target.waiting,
										failed: target.failed,
									})}
								</TableCell>
								<TableCell>
									<div class="flex flex-wrap gap-1">
										<Button
											color="secondary"
											aria-label={m.target_edit(name)}
											onclick={() => open(target)}
										>
											{m.edit()}
										</Button>
										<Button
											color="secondary"
											aria-label={m.target_test(name)}
											onclick={() => test(target)}
										>
											{m.test()}
										</Button>
										{#if target.failed > 0}
											<Button
												color="secondary"
												aria-label={m.target_retry(name)}
												onclick={() => retry(target)}
											>
												{m.retry()}
											</Button>
										{/if}
										<Button
											color="secondary"
											aria-label={m.target_remove(name)}
											onclick={() => (removing = target)}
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
				<Button data-add-target onclick={() => open()}>
					{m.target_add()}
				</Button>
			{:else}
				{#key form}
					<TargetForm target={form.target} oncancel={close} onsaved={saved} />
				{/key}
			{/if}
		</div>

		<div class="space-y-2">
			<Heading level={3}>{m.files_title()}</Heading>
			<Button
				color="secondary"
				data-refresh
				onclick={() => run(async () => ({}))}
			>
				{m.files_refresh()}
			</Button>
			{#if files.length === 0}
				<P>{m.files_empty()}</P>
			{:else}
				<Table>
					<TableCaption class="sr-only">{m.files_title()}</TableCaption>
					<TableHead>
						<TableRow>
							<TableHeaderCell scope="col">{m.files_created()}</TableHeaderCell>
							<TableHeaderCell scope="col">
								{m.files_protocol()}
							</TableHeaderCell>
							<TableHeaderCell scope="col">{m.files_target()}</TableHeaderCell>
							<TableHeaderCell scope="col">{m.column_state()}</TableHeaderCell>
							<TableHeaderCell scope="col">
								{m.files_attempts()}
							</TableHeaderCell>
						</TableRow>
					</TableHead>
					<TableBody>
						{#each files as file (file.id)}
							<TableRow>
								<TableCell>
									{m.files_at({ at: Temporal.Instant.from(file.createdAt) })}
								</TableCell>
								<TableCell>
									{file.protocol === undefined
										? m.files_unknown()
										: m.protocol_name({
												type: file.protocol.type,
												date: Temporal.PlainDate.from(file.protocol.date),
											})}
								</TableCell>
								<TableCell>{file.target}</TableCell>
								<TableCell>
									<span>{stateText(file.state)}</span>
									{#if file.lastError !== null}
										<span class="block text-xs text-muted">
											{errorText(file.lastError)}
										</span>
									{/if}
								</TableCell>
								<TableCell>{file.attempts}</TableCell>
							</TableRow>
						{/each}
					</TableBody>
				</Table>
			{/if}
		</div>
	</section>
{/if}

{#if removing !== undefined}
	{const target = $derived(removing)}
	<ConfirmDialog
		title={m.remove_title({ name: target.name })}
		confirmLabel={m.remove_confirm()}
		danger
		onconfirm={() => remove(target)}
		onabort={() => (removing = undefined)}
	>
		<P>{m.remove_text()}</P>
	</ConfirmDialog>
{/if}
