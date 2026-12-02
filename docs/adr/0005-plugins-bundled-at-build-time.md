# ADR 0005: Plugins are bundled at build time and enabled at runtime

- Status: accepted
- Date: 2026-12-02

## Context

Most features (todos, motions, attendance, scheduling, mail, calendars, printing, search) are plugins, and third parties can write more. The app is built with SvelteKit and Vite, which compile UI components and remote functions ahead of time. Loading plugin code at runtime would bypass that compilation and with it type safety, server-side rendering and a strict Content Security Policy.

## Decision

Plugins are installed at build time: they are listed in `plugins.config.ts` and bundled into the app. Admins enable and disable them at runtime; a disabled plugin's routes, actions, hooks, UI slots and messages are inactive on every instance. Installing a third-party plugin means rebuilding the image.

## Consequences

- Plugins are type-checked, server-rendered and covered by the CSP like core code.
- There is no plugin upload in the UI; the hosting documentation describes the rebuild flow.
- Enablement is shared state: it lives in the database, and changes propagate to every instance over the bus.
