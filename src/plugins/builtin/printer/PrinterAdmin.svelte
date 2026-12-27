<!--
	The administration of the printers, in the admin settings: the printers the instance may print on, their
	addresses and defaults, the default printer and the copies limit. Once another plugin offers a way to connect
	printers, each printer has a choice between IPP and those. A printer can be tested (its state and
	formats) and sent a test page once it is saved. Removing a printer is confirmed. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import {
		Alert,
		Button,
		Checkbox,
		ConfirmDialog,
		Field,
		Heading,
		Input,
		NoScriptNotice,
		P,
		Select,
	} from "@tingbok/plugin-sdk/ui";
	import { onMount } from "svelte";
	import { errorText } from "./errors.ts";
	import { m } from "./i18n.gen.js";

	const actions = usePluginActions("builtin:printer");

	type Sides = "one-sided" | "two-sided-long-edge" | "two-sided-short-edge";
	type ColorMode = "color" | "monochrome";
	/** An IPP attribute row of a printer: `key` keeps the row apart while it is edited. */
	type RawRow = { key: string; name: string; value: string };
	/** A printer row. `saved` rows exist on the server; a new row can be tested only after it is saved. */
	type Row = {
		key: string;
		id: string;
		name: string;
		/** What connects the printer: the key of a plugin's transport, or nothing for IPP. */
		transport: string;
		uri: string;
		defaults: Record<string, unknown>;
		sides: Sides;
		colorMode: ColorMode;
		copiesOverridable: boolean;
		allowedGroups: string;
		rawAttributes: RawRow[];
		saved: boolean;
	};

	type Transport = Awaited<
		ReturnType<typeof actions.printerSettings>
	>["transports"][number];

	let rows = $state<Row[]>([]);
	let transports = $state.raw<Transport[]>([]);
	let defaultPrinterId = $state("");
	let maxCopies = $state("10");
	/** The settings have arrived. Until then nothing can be changed or saved, which would overwrite them. */
	let loaded = $state(false);
	let failure = $state("");
	let notice = $state("");
	let results = $state<Record<string, string>>({});
	let removing = $state<string | undefined>(undefined);

	async function load(): Promise<void> {
		const settings = await actions.printerSettings({});
		transports = settings.transports;
		rows = settings.printers.map((printer) => ({
			key: printer.id,
			id: printer.id,
			name: printer.name,
			transport: printer.transport ?? "",
			uri: printer.uri,
			defaults: { ...printer.defaults },
			sides: printer.defaults.sides ?? "one-sided",
			colorMode: printer.defaults.colorMode ?? "color",
			copiesOverridable: printer.userOverridable.includes("copies"),
			allowedGroups: (printer.allowedGroups ?? []).join(", "),
			rawAttributes: (printer.defaults.rawIppAttributes ?? []).map(
				(attribute) => ({
					key: crypto.randomUUID(),
					name: attribute.name,
					value: attribute.value,
				}),
			),
			saved: true,
		}));
		defaultPrinterId = settings.defaultPrinterId ?? "";
		maxCopies = String(settings.maxCopies);
		loaded = true;
	}

	onMount(() => {
		load().catch(() => {
			failure = m.admin_failed();
		});
	});

	const transportOf = (row: Row) =>
		transports.find(({ key }) => key === row.transport);
	/** Whether the plugin that connects the printer does not run: it stays chosen until somebody picks another. */
	const isMissing = (row: Row) =>
		row.transport !== "" && transportOf(row) === undefined;
	/** The label of the printer's address; none when its transport asks for none. */
	const addressLabel = (row: Row) =>
		row.transport === "" ? m.admin_uri() : transportOf(row)?.address;

	/** A new printer row with a random id, which the server checks when the rows are saved. */
	function addRow(): void {
		const key = crypto.randomUUID();
		rows = [
			...rows,
			{
				key,
				id: `p-${key.slice(0, 8)}`,
				name: "",
				transport: "",
				uri: "",
				defaults: {},
				sides: "one-sided",
				colorMode: "color",
				copiesOverridable: false,
				allowedGroups: "",
				rawAttributes: [],
				saved: false,
			},
		];
	}

	function removeRow(key: string): void {
		rows = rows.filter((row) => row.key !== key);
		removing = undefined;
	}

	/** The group names a comma-separated text holds, without the blanks. */
	function groupsOf(text: string): string[] {
		return text
			.split(",")
			.map((group) => group.trim())
			.filter((group) => group !== "");
	}

	/** Adds an empty IPP attribute row to a printer. */
	function addAttribute(row: Row): void {
		row.rawAttributes = [
			...row.rawAttributes,
			{ key: crypto.randomUUID(), name: "", value: "" },
		];
	}

	async function save(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		notice = "";
		failure = "";
		try {
			await actions.savePrinters({
				printers: rows.map((row) => ({
					id: row.id,
					name: row.name,
					...(row.transport === "" ? {} : { transport: row.transport }),
					uri: row.uri,
					defaults: {
						...row.defaults,
						sides: row.sides,
						colorMode: row.colorMode,
						rawIppAttributes: row.rawAttributes
							.filter((attribute) => attribute.name.trim() !== "")
							.map((attribute) => ({
								name: attribute.name.trim(),
								value: attribute.value.trim(),
							})),
					},
					userOverridable: row.copiesOverridable ? ["copies"] : [],
					allowedGroups: groupsOf(row.allowedGroups),
				})),
				...(defaultPrinterId !== "" ? { defaultPrinterId } : {}),
				maxCopies: Number(maxCopies),
			});
			notice = m.admin_saved();
			await load();
		} catch (caught) {
			failure = errorText(caught, m.admin_failed());
		}
	}

	async function test(row: Row): Promise<void> {
		try {
			const summary = await actions.testConnection({ printerId: row.id });
			results[row.key] = summary
				? summary.formats.length === 0
					? m.admin_test_state({ state: summary.state })
					: m.admin_test_result({
							state: summary.state,
							formats: summary.formats.join(", "),
						})
				: m.admin_test_failed();
		} catch {
			results[row.key] = m.admin_test_failed();
		}
	}

	async function testPage(row: Row): Promise<void> {
		try {
			await actions.testPage({ printerId: row.id });
			results[row.key] = m.admin_test_page_queued();
		} catch (caught) {
			results[row.key] = errorText(caught, m.admin_test_page_failed());
		}
	}
</script>

<section class="flex flex-col gap-4" aria-labelledby="printer-admin-title">
	<NoScriptNotice />

	<Heading level={2} id="printer-admin-title">{m.admin_title()}</Heading>

	{#if failure}
		<Alert kind="danger">
			<p role="alert">{failure}</p>
		</Alert>
	{/if}
	{#if notice}
		<Alert kind="success">
			<p role="status">{notice}</p>
		</Alert>
	{/if}

	{#if loaded && rows.length === 0}
		<P>{m.admin_empty()}</P>
	{/if}

	<form class="flex flex-col gap-6" onsubmit={save}>
		{#each rows as row (row.key)}
			<section
				class="flex flex-col gap-3 rounded border border-current/20 p-3"
				aria-label={row.name || m.admin_name()}
			>
				<Field label={m.admin_name()}>
					<Input bind:value={row.name} />
				</Field>
				{#if transports.length > 0 || isMissing(row)}
					<Field label={m.admin_transport()}>
						<Select bind:value={row.transport}>
							<option value="">{m.admin_transport_ipp()}</option>
							{#each transports as { key, label } (key)}
								<!-- The value is spread: a plain `value={…}` makes Svelte add a fallback for a missing value, which can never be taken. -->
								<option {...{ value: key }}>{label}</option>
							{/each}
							{#if isMissing(row)}
								<option {...{ value: row.transport }}>
									{m.admin_transport_missing({ transport: row.transport })}
								</option>
							{/if}
						</Select>
					</Field>
				{/if}
				{#if addressLabel(row) !== undefined}
					<Field
						label={addressLabel(row)!}
						hint={row.transport === "" ? "ipp:// or ipps://" : undefined}
					>
						<Input bind:value={row.uri} />
					</Field>
				{/if}
				<Field label={m.print_sides()}>
					<Select bind:value={row.sides}>
						<option value="one-sided">{m.sides_one_sided()}</option>
						<option value="two-sided-long-edge">{m.sides_long_edge()}</option>
						<option value="two-sided-short-edge">{m.sides_short_edge()}</option>
					</Select>
				</Field>
				<Field label={m.print_color()}>
					<Select bind:value={row.colorMode}>
						<option value="color">{m.color_color()}</option>
						<option value="monochrome">{m.color_monochrome()}</option>
					</Select>
				</Field>
				<Checkbox bind:checked={row.copiesOverridable}>
					{m.admin_copies_overridable()}
				</Checkbox>
				<Field
					label={m.admin_allowed_groups()}
					hint={m.admin_allowed_groups_hint()}
				>
					<Input bind:value={row.allowedGroups} />
				</Field>
				{#if row.transport === ""}
					<div class="flex flex-col gap-3">
						<P>{m.admin_raw_hint()}</P>
						{#each row.rawAttributes as attribute (attribute.key)}
							<div class="flex flex-wrap items-end gap-2">
								<Field label={m.admin_raw_name()}>
									<Input bind:value={attribute.name} />
								</Field>
								<Field label={m.admin_raw_value()}>
									<Input bind:value={attribute.value} />
								</Field>
								<Button
									type="button"
									color="danger"
									onclick={() =>
										(row.rawAttributes = row.rawAttributes.filter(
											(item) => item.key !== attribute.key,
										))}
								>
									{m.admin_raw_remove()}
								</Button>
							</div>
						{/each}
						<div>
							<Button
								type="button"
								color="secondary"
								onclick={() => addAttribute(row)}
							>
								{m.admin_raw_add()}
							</Button>
						</div>
					</div>
				{/if}
				<div class="flex flex-wrap gap-2">
					{#if row.transport === "" || transportOf(row)?.testable}
						<Button
							type="button"
							color="secondary"
							disabled={!row.saved}
							onclick={() => test(row)}
						>
							{m.admin_test_connection()}
						</Button>
					{/if}
					<Button
						type="button"
						color="secondary"
						disabled={!row.saved}
						onclick={() => testPage(row)}
					>
						{m.admin_test_page()}
					</Button>
					<Button
						type="button"
						color="danger"
						onclick={() => (removing = row.key)}
					>
						{m.admin_remove()}
					</Button>
				</div>
				{#if results[row.key]}
					<p role="status" class="text-sm">{results[row.key]}</p>
				{/if}
			</section>
		{/each}

		<Button type="button" color="secondary" disabled={!loaded} onclick={addRow}>
			{m.admin_add()}
		</Button>

		<Field label={m.setting_default_printer()}>
			<Select bind:value={defaultPrinterId} disabled={!loaded}>
				<option value="">{m.admin_default_none()}</option>
				{#each rows.filter((row) => row.saved) as row (row.key)}
					<option value={row.id + ""}>{row.name || row.id}</option>
				{/each}
			</Select>
		</Field>
		<Field label={m.setting_max_copies()}>
			<Input
				type="number"
				min="1"
				max="100"
				disabled={!loaded}
				bind:value={maxCopies}
			/>
		</Field>

		<div class="flex justify-end">
			<Button type="submit" disabled={!loaded}>{m.admin_save()}</Button>
		</div>
	</form>

	{#if removing !== undefined}
		{const target = $derived(removing)}
		<ConfirmDialog
			title={m.admin_remove_title()}
			confirmLabel={m.admin_remove_confirm()}
			danger
			onconfirm={() => removeRow(target)}
			onabort={() => (removing = undefined)}
		>
			<P>{m.admin_remove_message()}</P>
		</ConfirmDialog>
	{/if}
</section>
