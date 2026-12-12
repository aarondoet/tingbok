<!--
	Chooses one people group by typing (the setting kind `people-group` is picked with it). `selected` is
	the chosen option; its value is the group id. Needs JavaScript.
-->
<script lang="ts">
	import { usePluginActions } from "@tingbok/plugin-sdk/client";
	import { Combobox, type ComboboxOption } from "@tingbok/plugin-sdk/ui";

	type Props = {
		selected?: ComboboxOption | undefined;
		id?: string;
		/** The accessible name, when the picker is not inside a `Field`. */
		"aria-label"?: string;
		name?: string;
		disabled?: boolean;
	};
	let { selected = $bindable(), ...rest }: Props = $props();

	const actions = usePluginActions("builtin:people");
	const search = async (query: string) => {
		const needle = query.trim().toLowerCase();
		return (await actions.listGroups({}))
			.filter(
				(group) =>
					needle === "" ||
					group.displayName.toLowerCase().includes(needle) ||
					group.handle.includes(needle),
			)
			.map((group) => ({ value: group.groupId, label: group.displayName }));
	};
</script>

<Combobox bind:selected {search} {...rest} />
