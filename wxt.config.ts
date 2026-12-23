import { defineConfig } from 'wxt';

export default defineConfig({
  manifest: {
    name: 'ویرا — دستیار هوشمند نگارش',
    description: 'بازنویسی و اصلاح متن‌های انتخاب‌شده با سرویس هوش مصنوعی دلخواه شما',
    permissions: ['storage', 'activeTab'],
    web_accessible_resources: [{ resources: ['vira-mark.svg'], matches: ['http://*/*', 'https://*/*'] }],
    host_permissions: ['https://api.github.com/*'],
    optional_host_permissions: ['http://*/*', 'https://*/*'],
    commands: {
      'open-assistant': {
        suggested_key: { default: 'Alt+Shift+A' },
        description: 'باز کردن دستیار نگارش ویرا',
      },
    },
  },
});
