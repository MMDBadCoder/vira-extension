import { expect, test } from 'vitest';
import { cleanupPersian } from '../../lib/persian-cleanup';
import { lostEmoji } from '../../lib/emoji';
import { newerRelease } from '../../lib/releases';

test('cleans Persian text while preserving formatting, URLs, code and emoji', () => {
  const input = 'مي روم ،خوب؟بله 👩🏽‍💻\nمی ناب، كافه https://example.com/ي `ك`';
  const expected = 'می‌روم، خوب؟ بله 👩🏽‍💻\nمی ناب، کافه https://example.com/ي `ك`';
  expect(cleanupPersian(input)).toBe(expected);
  expect(cleanupPersian(expected)).toBe(expected);
  expect(cleanupPersian('v1.2.3 ۱۲۳.۴۵ #كافه')).toBe('v1.2.3 ۱۲۳.۴۵ #كافه');
});

test('detects changed or missing emoji without splitting combined emoji', () => {
  expect(lostEmoji('👩🏽‍💻 🇮🇷 1️⃣ ❤️ 🙂🙂', '🙂 👩🏽‍💻 flag 🇮🇷 1️⃣ ❤️ 🙂')).toBe(false);
  expect(lostEmoji('🙂🙂', '🙂')).toBe(true);
  expect(lostEmoji('👩🏽‍💻', '👩‍💻')).toBe(true);
  expect(lostEmoji('🇮🇷 1️⃣ ❤️', '🇮🇷 1 ❤️')).toBe(true);
});

test('compares numeric versions and uses only the official release download', () => {
  expect(newerRelease('1.5.2', 'v1.10.0')?.download).toBe(
    'https://github.com/MMDBadCoder/vira-extension/releases/download/v1.10.0/vira-extension-1.10.0-chrome.zip',
  );
  for (const tag of ['v1.5.2', 'v1.4.99', 'v1.6.0-beta', 'https://example.com']) {
    expect(newerRelease('1.5.2', tag)).toBeUndefined();
  }
});
