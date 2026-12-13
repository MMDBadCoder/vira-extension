import { defineWebExtConfig } from 'wxt';

// The dev launcher supplies Playwright's headless Chromium and an isolated profile.
export default defineWebExtConfig({ disabled: true });
