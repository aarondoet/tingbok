/**
 * The saves of the plugin sections in a meeting type's form. The type is saved first; the sections then
 * save their own parts, in the order they registered, and only when the type was saved. A section whose
 * save fails reports that itself, and the others still run.
 */
export interface SectionSaves {
	/** Registers a section's save; returns the function that removes it. */
	register(save: () => Promise<boolean>): () => void;
	/** Saves the type with `submit`; when that succeeded, runs every registered save. Reports the type's result. */
	saveType(submit: () => Promise<boolean>): Promise<boolean>;
}

export function createSectionSaves(): SectionSaves {
	const saves = new Set<() => Promise<boolean>>();
	return {
		register(save) {
			saves.add(save);
			return () => {
				saves.delete(save);
			};
		},
		async saveType(submit) {
			if (!(await submit())) return false;
			for (const save of saves) await save();
			return true;
		},
	};
}
