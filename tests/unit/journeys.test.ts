import { afterEach, expect, test, vi } from 'vitest';
import { captureSelection, replaceSelection } from '../../lib/selection';
import { defaults, localizeProfiles, parseSettings } from '../../lib/settings';

class Input {
  type = 'text';
  autocomplete = '';
  value = 'یک متن خوب';
  selectionStart = 3;
  selectionEnd = 6;
  isConnected = true;
  readOnly = false;
  disabled = false;
  maxLength = -1;
  focus = vi.fn();
  setSelectionRange = vi.fn();
  getBoundingClientRect = vi.fn();
  dispatchEvent = vi.fn(() => true);
  setRangeText(text: string, start: number, end: number) {
    this.value = this.value.slice(0, start) + text + this.value.slice(end);
  }
}
function setup() {
  const input = new Input();
  vi.stubGlobal('HTMLInputElement', Input);
  vi.stubGlobal('HTMLTextAreaElement', class {});
  vi.stubGlobal('InputEvent', Event);
  vi.stubGlobal('document', { activeElement: input, execCommand: vi.fn(() => true) });
  return input;
}
afterEach(() => vi.unstubAllGlobals());

test.each(['password', 'number', 'checkbox', 'date', 'hidden'])('ignores selection in %s fields', type => {
  const input = setup();
  input.type = type;
  expect(captureSelection()).toBeUndefined();
});
test.each(['text', 'search', 'url', 'tel'])('recovers from a successful native command that inserts nothing in %s', type => {
  const input = setup();
  input.type = type;
  replaceSelection(captureSelection()!, 'پاسخ');
  expect(input.value).toBe('یک پاسخ خوب');
  expect(input.dispatchEvent.mock.calls).toHaveLength(2);
});
test.each(['disconnected', 'changed', 'readonly', 'disabled', 'too long', 'cancelled'])('preserves the field when replacement is %s', reason => {
  const input = setup();
  const selection = captureSelection()!;
  if (reason === 'disconnected') input.isConnected = false;
  if (reason === 'changed') input.value += '!';
  if (reason === 'readonly') input.readOnly = true;
  if (reason === 'disabled') input.disabled = true;
  if (reason === 'too long') input.maxLength = 1;
  if (reason === 'cancelled') input.dispatchEvent.mockReturnValue(false);
  const before = input.value;
  expect(() => replaceSelection(selection, 'پاسخ')).toThrow();
  expect(input.value).toBe(before);
});
test.each(defaults().profiles)('ships Persian instructions for $id', profile => {
  expect(profile.instruction).toMatch(/[آ-ی]/);
  expect(profile.instruction).not.toMatch(/[a-z]/i);
});
test('loading saved profiles preserves user-written instructions and order', () => {
  const settings = defaults();
  settings.profiles.reverse();
  settings.profiles[0]!.instruction = 'My custom instruction';
  expect(localizeProfiles(parseSettings(settings))).toEqual(settings);
});
