/*
 * The server's answers to the plugins' availability predicates, as reactive state. The root layout builds
 * it from its data and updates it on every navigation, so a navigation item's `when` follows the answers
 * of the page it is shown on. An unknown key is unavailable.
 */
export class Availability {
	#answers = $state.raw<Readonly<Record<string, boolean>>>({});

	constructor(answers: Readonly<Record<string, boolean>> = {}) {
		this.#answers = answers;
	}

	/** Replaces the answers with the ones of a newer page. */
	set(answers: Readonly<Record<string, boolean>>): void {
		this.#answers = answers;
	}

	/** Whether the answer for `key` (`<plugin>/<name>`) is available. */
	has(key: string): boolean {
		return this.#answers[key] === true;
	}
}
