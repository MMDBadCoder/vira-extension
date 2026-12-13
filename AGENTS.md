# Vira extension development

- Use the product requirements in `prd.txt` and the title and brand in `brand & title.txt`. Build the extension with WXT, strict TypeScript, and Chrome Manifest V3. Keep the product UI in Persian with RTL support.
- Keep the extension smoke suite working before adding product features. Maintain automated regressions for affected product behavior as features land. Use Vitest for units and Playwright with the bundled Chromium channel for browser tests.
- Run automated browser work on headless Linux. Use a fresh browser profile per test and a temporary development profile. Use headless Chromium by default and run headed checks through Xvfb. Never require desktop access or manual browser interaction for an automatable check.
- Use `npm run dev` for automatic development builds, unpacked installation, and reload on source changes. Use the repository Chrome DevTools MCP configuration to inspect and debug the isolated development browser. Keep its debugging endpoint on loopback.
- Exercise the built extension in Chromium. Preserve smoke coverage for the popup, content script, background messaging, local storage, reload, screenshots, runtime errors, and Chrome DevTools MCP.
- Preserve browser console logs, screenshots, and Playwright traces for diagnosis. Treat unexpected browser runtime errors as test failures.
- Run `npm run verify` before reporting completion. Fix failures, rerun affected checks, and report actual test results and any outstanding limitations.

## Local commands

Run `npm ci` and `npx playwright install chromium` on a new checkout. The Linux host needs Chromium's shared libraries, Xvfb, and xauth. Run `npm run verify` for the production build, type-check, unit tests, headless and Xvfb browser tests, and the intentional runtime error probe.

Run `npm run dev` for a disposable headless browser with the development extension already installed. The repository MCP configuration connects to its loopback endpoint on port 9222. The Playwright browser tests use their own ephemeral ports. Stop the development launcher to close its browser and remove its profile.

Find browser logs, screenshots, and traces under `test-results/`. The HTML reports are in `playwright-report/`, `playwright-report-headed/`, and `playwright-report-probe/`. The last report records the deliberate Playwright failure that the verification command checks as a passing diagnostic test.

## Release and compatibility

Run `npm run package` to produce the distributable Chrome ZIP beside the unpacked `.output/chrome-mv3` build. The extension requires a compatible Chat Completions endpoint chosen by the user. Local automated provider fixtures exercise the protocol without real API credentials and simulate the browser's native permission consent in Chrome tests.

Browser regression coverage uses standard HTML inputs, textareas, contenteditable, and ordinary webpage text. Complex editors in Gmail, WhatsApp Web, Telegram Web, Outlook, GitHub, Jira, Notion, Google Docs, and Monaco have no application-specific integration or signed-in compatibility certification. Chrome internal pages are outside content script coverage. Replacement and native undo depend on the target editor. Use the plain-text copy action when replacement is unavailable.
