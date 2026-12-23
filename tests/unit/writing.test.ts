import { expect, test } from 'vitest';
import { mask, restore } from '../../lib/rewrite';
import { defaults, endpoint, excluded, parseSettings } from '../../lib/settings';

test('masks literally, in order, and reverses the same snapshot', () => {
  const mappings = [
    { id: '1', original: 'طرح.*', replacement: 'نام', enabled: true },
    { id: '2', original: 'نام', replacement: 'ب', enabled: true },
    { id: '3', original: 'طرح', replacement: 'غیرفعال', enabled: false },
  ];
  expect(mask('طرح.*، طرح.* و طرح', mappings)).toBe('ب، ب و طرح');
  expect(restore('ب، ب و طرح', mappings)).toBe('طرح.*، طرح.* و طرح');
  expect(restore('ترجمه‌شده', mappings)).toBe('ترجمه‌شده');
});

test('literal substitutions preserve case and special replacement characters', () => {
  const mappings = [{ id: '1', original: 'A.$', replacement: '$&', enabled: true }];
  expect(mask('A.$ / a.$', mappings)).toBe('$& / a.$');
  expect(restore('$&', mappings)).toBe('A.$');
});

test('normalizes provider endpoints and rejects embedded credentials and non-web URLs', () => {
  expect(endpoint('https://host.test/gateway/v1///', 'models').href).toBe('https://host.test/gateway/v1/models');
  expect(endpoint('https://host.test/v1/chat/completions', 'chat/completions').href).toBe('https://host.test/v1/chat/completions');
  for (const address of ['file:///tmp/api', 'https://key@host.test/v1', 'https://host.test/v1?secret=yes']) {
    expect(() => endpoint(address, 'models')).toThrow();
  }
});

test('validates imported settings and projects only supported fields', () => {
  const settings = { ...defaults(), excluded: ['https://example.test/path'], apiKey: 'ignored' };
  const clean = parseSettings(settings);
  expect(clean).not.toHaveProperty('apiKey');
  expect(excluded(clean, 'https://sub.example.test/path')).toBe(true);
  expect(excluded(clean, 'https://another-example.test')).toBe(false);
  expect(parseSettings({ ...defaults(), enabled: true }).enabled).toBe(true);
  expect(() => parseSettings({ ...defaults(), schemaVersion: 999 })).toThrow();
  expect(() => parseSettings({ ...defaults(), mappings: [{ id: '1', original: '', replacement: 'x', enabled: true }] })).toThrow();
});
