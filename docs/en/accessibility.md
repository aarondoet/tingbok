---
title: Accessibility statement
order: 90
audience: user
---

# Accessibility statement

Everyone should be able to read and write protocols in Tingbok. This page says what we aim for, how we check it and what is still open. It covers the Tingbok software; the texts, images and attachments of the protocols are up to the people who write them.

## Our goal

Tingbok aims to meet the Web Content Accessibility Guidelines (WCAG) 2.2 at level AA. That includes:

- **Keyboard:** everything works without a mouse. Agenda items, for example, can be moved with buttons as well as by dragging.
- **Screen readers:** pages have landmarks, a heading structure and a link to skip the navigation. Changes such as "All changes are saved" are announced.
- **Contrast and colour:** text is readable in the light and the dark theme, and nothing is told by colour alone.
- **Touch:** on touch screens, buttons and fields are larger.
- **Motion:** animations are left out if your system asks for that.
- **Language:** the app is available in English and German, and each page names its language.
- **No JavaScript needed for reading:** see [Getting started](getting-started.md#without-javascript).

## How we check it

Every change to Tingbok is tested automatically with axe, a tool that finds common accessibility problems: each component on its own and the pages in both themes and both languages. A change that causes a finding is not accepted. Keyboard use and focus are tested automatically as well.

Automatic tests find only a part of all problems. The rest takes people who check by hand.

## What is still open

- **The editors have not had their full manual review yet.** The check with screen readers and with the keyboard alone is planned before the first release.
- **PDFs** have not been checked for accessibility. The page of a protocol has the same content and is the better choice with a screen reader.
- **No independent audit** has taken place.

## If something does not work for you

Tell the people who run this instance, for example your administrator; they also help with the content of protocols. Problems with the software itself can be reported in the [issue list of the project](https://github.com/aarondoet/tingbok/issues). Say which page it is, what you wanted to do, and which browser and assistive technology you use.

Last updated: December 2026.
