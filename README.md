# ویرا · Vira

**A Persian-first writing assistant for Chrome.** Select text on a webpage to improve it with your own Chat Completions compatible AI provider. Choose a writing profile, review the final text or a color-coded diff, then copy or replace the selection.

![Vira popup](docs/images/popup.png)

## Features

- Persian RTL interface with reusable writing profiles
- Offline Persian cleanup for common half-space, punctuation, and letter corrections
- A warning when an AI rewrite changes or drops an original emoji
- A popup notice and download link for new GitHub releases
- Review final text and highlighted changes before applying
- Optional confidential phrase replacement before sending text to your provider
- Configure a compatible Chat Completions endpoint, model, and API key
- Manage excluded websites from either the popup or settings

![Writing assistant](docs/images/selection-assistant.png)

![Writing profile settings](docs/images/settings-profiles.png)

## Install

1. Download `vira-extension-1.6.0-chrome.zip` from the [1.6.0 release](https://github.com/MMDBadCoder/vira-extension/releases/tag/v1.6.0) and extract it.
2. Open `chrome://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Enable Vira in its popup to use offline Persian cleanup. For AI rewrites, enter your provider endpoint, model, and API key in settings.

AI rewrites send selected text to the provider you configure. Offline cleanup runs entirely in the browser. The popup checks GitHub for a new release up to once a day using a request for public release metadata. Review that provider’s data handling before use. Confidential phrase replacement is optional and does not guarantee anonymization.

## Development

```sh
npm ci
npx playwright install chromium
npm run dev
```

Run the full automated checks with `npm run verify`. Build a distributable ZIP with `npm run package`.
