import { describe, expect, it, vi } from "vitest";
import {
	applyTheme,
	browserStorage,
	readTheme,
	THEME_KEY,
	writeTheme,
} from "./theme.ts";

const memory = (initial: Record<string, string> = {}) => {
	const values = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, value),
		removeItem: (key: string) => void values.delete(key),
		values,
	};
};
const blocked = {
	getItem: () => {
		throw new Error("blocked");
	},
	setItem: () => {
		throw new Error("blocked");
	},
	removeItem: () => {
		throw new Error("blocked");
	},
};

describe("readTheme", () => {
	it("returns the stored light or dark choice, and system otherwise", () => {
		expect(readTheme(memory({ theme: "dark" }))).toBe("dark");
		expect(readTheme(memory({ theme: "light" }))).toBe("light");
		expect(readTheme(memory({ theme: "purple" }))).toBe("system");
		expect(readTheme(memory())).toBe("system");
		expect(readTheme(undefined)).toBe("system");
		expect(readTheme(blocked)).toBe("system");
	});
});

describe("applyTheme and writeTheme", () => {
	it("set data-theme for an explicit choice and remove it for system", () => {
		const root = { dataset: {} as DOMStringMap };
		applyTheme("dark", root);
		expect(root.dataset.theme).toBe("dark");
		applyTheme("system", root);
		expect(root.dataset.theme).toBeUndefined();
	});

	it("store explicit choices and forget system", () => {
		const storage = memory();
		const root = { dataset: {} as DOMStringMap };
		writeTheme("light", storage, root);
		expect(storage.values.get(THEME_KEY)).toBe("light");
		expect(root.dataset.theme).toBe("light");
		writeTheme("system", storage, root);
		expect(storage.values.has(THEME_KEY)).toBe(false);
		expect(root.dataset.theme).toBeUndefined();
	});

	it("still apply the choice when storage fails", () => {
		const root = { dataset: {} as DOMStringMap };
		writeTheme("dark", blocked, root);
		expect(root.dataset.theme).toBe("dark");
		writeTheme("system", undefined, root);
		expect(root.dataset.theme).toBeUndefined();
	});
});

describe("browserStorage", () => {
	it("returns localStorage, or nothing when the browser blocks it", () => {
		const storage = memory();
		vi.stubGlobal("localStorage", storage);
		expect(browserStorage()).toBe(storage);
		vi.unstubAllGlobals();
		const original = Object.getOwnPropertyDescriptor(
			globalThis,
			"localStorage",
		);
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			get() {
				throw new Error("SecurityError");
			},
		});
		expect(browserStorage()).toBeUndefined();
		if (original) Object.defineProperty(globalThis, "localStorage", original);
		else delete (globalThis as { localStorage?: unknown }).localStorage;
	});
});
