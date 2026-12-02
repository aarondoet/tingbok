# ADR 0011: PDF through headless Chromium; templates in LiquidJS

- Status: accepted
- Date: 2026-12-02

## Context

Protocols are exported and published as A4 PDFs that must look right: print CSS with page breaks, headers and footers, fonts. Admins customise the templates, so the template language must be safe to expose.

## Decision

PDFs are rendered by headless Chromium (driven by `playwright-core`) from server-rendered HTML with print CSS. Templates are written in LiquidJS, a sandboxed template language. The default image ships Chromium and fonts; a slim image variant without PDF export can be built.

## Consequences

- Full print-CSS fidelity, the same rendering as the browser.
- Chromium makes the default image larger and needs a pool with timeouts per instance.
- `playwright-core` is a runtime dependency (it locates the browser binary at runtime).
