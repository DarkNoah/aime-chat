---
name: browser
description: Browser automation for AI agents through the Exec tool's browser module. Use when the user needs to interact with websites, including navigating pages, filling forms, clicking buttons, taking screenshots, extracting data, inspecting network requests and responses, testing web apps, or automating any browser task. Triggers include requests to "open a website", "fill out a form", "click a button", "take a screenshot", "scrape data from a page", "capture the API calls", "test this web app", "login to a site", "automate browser actions", or any task requiring programmatic web interaction.
autoInstall: true
allowed-tools: Exec
---

# Browser Automation

AIME Chat has a browser built into the chat preview. Drive it from JavaScript in
the `Exec` tool with `import * as browser from 'browser'`; there is no browser
CLI and no other browser to launch.

- All chat threads share cookies and login state. Each thread owns its own tabs
  (IDs such as `t1`) and can only see and control those.
- Calls act on the thread's automation tab. Tabs persist across Exec calls.
- Only `text()` and `image()` produce output. Emit just what you need.

## Workflow

1. `await browser.goto(url)` opens the URL (creating a tab if needed).
2. `text(await browser.snapshot())` returns an accessibility snapshot. Find
   elements by their refs, e.g. `button "Sign in" [ref=e12]`.
3. Act with `click('e12')`, `fill('e7', 'me@example.com')`, `press('Enter')`,
   `select(target, value)`, `check(target)`, `hover(target)`. A target is a ref or
   a Playwright selector such as `text=Sign in` or `#email`. Refs change after
   navigation, so take a new snapshot before acting again.
4. Several steps can run in one script; wait for changes with
   `wait('text=Welcome')`, `wait({ url: '/dashboard' })` or `wait(500)`.
5. `image(await browser.screenshot())` only to check visual layout;
   `readText(target?)` and `evaluate(fn, arg)` extract data.

```js
import * as browser from 'browser';
await browser.goto('https://example.com/login');
await browser.fill('#email', 'me@example.com');
await browser.fill('#password', 'secret', { submit: true });
await browser.wait({ url: '/dashboard' });
text(await browser.snapshot());
```

## Network capture

Call `browser.start()` before navigating or clicking to record the requests and
responses of the thread's tabs, including the user's own interactions, until
`browser.stop()`.

```js
import * as browser from 'browser';
await browser.start({ clear: true });
await browser.click('e12');
await browser.wait(1000);
const { requests } = await browser.list({ resourceType: ['xhr', 'fetch'] });
text(requests);
text(await browser.read(requests[0].id));
```

`list()` filters by `query` (case-insensitive search in URLs, headers and bodies),
`url`, `method`, `status`, `resourceType`, `state`, `tabId`, `limit` and `offset`.
Credentials are redacted, textual bodies including scripts and stylesheets are
kept up to 64 KB, and records expire after 15 minutes.

## Dialogs and uploads

If an action opens an alert, confirm, prompt or file chooser, it returns
`{ dialog: { type, message } }` or `{ fileChooser }`. Answer it with
`browser.dialog({ accept, promptText })` or `browser.dialog({ files })` before any
other action on that tab. `upload(target, paths)` sets files on an input directly.

## Tabs

`tabs()` lists tabs, `newTab(url?)`, `switchTab(idOrIndex)` and
`closeTab(idOrIndex?)` manage them, and `close()` closes all of the thread's tabs.
