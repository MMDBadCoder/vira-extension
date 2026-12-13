type Field = HTMLTextAreaElement | HTMLInputElement;

type FieldSelection = {
  kind: 'field'; field: Field; start: number; end: number; value: string; text: string; rect: DOMRect;
};
type RangeSelection = {
  kind: 'range'; range: Range; editor: HTMLElement | null; editorText: string; text: string; rect: DOMRect;
  startNode: Node; endNode: Node; startOffset: number; endOffset: number; rangeText: string;
};
export type TextSelection = FieldSelection | RangeSelection;

function focusedElement() {
  let focused = document.activeElement;
  while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
  return focused;
}

function containingEditor(node: Node) {
  let editor = node instanceof HTMLElement ? node : node.parentElement;
  if (!editor?.isContentEditable) return null;
  while (editor.parentElement?.isContentEditable) editor = editor.parentElement;
  return editor;
}

const supported = new Set(['text', 'search', 'url', 'tel']);

export function captureSelection(): TextSelection | undefined {
  const focused = focusedElement();
  if (focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement) {
    if (focused instanceof HTMLInputElement &&
        (!supported.has(focused.type) || focused.autocomplete.includes('password'))) return;
    if (focused.disabled) return;
    const start = focused.selectionStart;
    const end = focused.selectionEnd;
    if (start === null || end === null || start === end) return;
    const value = focused.value;
    const text = value.slice(start, end);
    if (!text.trim()) return;
    return { kind: 'field', field: focused, start, end, value, text, rect: focused.getBoundingClientRect() };
  }
  const selection = document.getSelection();
  if (!selection || selection.rangeCount !== 1 || selection.isCollapsed) return;
  const range = selection.getRangeAt(0).cloneRange();
  const text = selection.toString();
  if (!text.trim()) return;
  const editor = containingEditor(range.startContainer);
  const endEditor = containingEditor(range.endContainer);
  const writable = editor === endEditor ? editor : null;
  const end = range.cloneRange();
  end.collapse(false);
  const rect = end.getBoundingClientRect();
  return { kind: 'range', range, editor: writable, editorText: writable?.innerText ?? '',
    text, rect: rect.height ? rect : range.getBoundingClientRect(),
    startNode: range.startContainer, endNode: range.endContainer,
    startOffset: range.startOffset, endOffset: range.endOffset, rangeText: range.toString() };
}

export function editable(selection: TextSelection) {
  return selection.kind === 'field' ? !selection.field.readOnly && !selection.field.disabled : Boolean(selection.editor);
}

export function sameSelection(first: TextSelection, second: TextSelection) {
  if (first.text !== second.text) return false;
  if (first.kind === 'field' && second.kind === 'field') {
    return first.field === second.field && first.value === second.value && first.start === second.start && first.end === second.end;
  }
  return first.kind === 'range' && second.kind === 'range' &&
    first.startNode === second.startNode && first.endNode === second.endNode &&
    first.startOffset === second.startOffset && first.endOffset === second.endOffset;
}

const stale = 'متن اصلی تغییر کرده است. می‌توانید متن جدید را کپی کنید.';
const unsupported = 'جایگزینی مستقیم در این ویرایشگر امکان‌پذیر نیست.';

export function replaceSelection(selection: TextSelection, text: string) {
  if (!editable(selection)) throw new Error(unsupported);
  if (selection.kind === 'field') {
    const { field, start, end, value } = selection;
    if (!field.isConnected || field.value !== value ||
        (field instanceof HTMLInputElement && !supported.has(field.type))) throw new Error(stale);
    if (field instanceof HTMLInputElement && /[\r\n]/.test(text)) throw new Error(unsupported);
    if (field.maxLength >= 0 && value.length - (end - start) + text.length > field.maxLength) throw new Error(unsupported);
    field.focus({ preventScroll: true });
    if (field.value !== value) throw new Error(stale);
    field.setSelectionRange(start, end);
    document.execCommand('insertText', false, text);
    if (field.value === value.slice(0, start) + text + value.slice(end)) return;
    if (field.value !== value) throw new Error(stale);
    const before = new InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true,
      inputType: 'insertReplacementText', data: text });
    if (!field.dispatchEvent(before)) throw new Error(unsupported);
    if (field.value !== value) throw new Error(stale);
    field.setRangeText(text, start, end, 'end');
    field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true,
      inputType: 'insertReplacementText', data: text }));
    return;
  }
  const { editor, range, editorText, startNode, endNode, startOffset, endOffset, rangeText } = selection;
  function valid() {
    return editor?.isConnected && editor.isContentEditable && editor.innerText === editorText &&
      editor.contains(startNode) && editor.contains(endNode) &&
      range.startContainer === startNode && range.endContainer === endNode &&
      range.startOffset === startOffset && range.endOffset === endOffset &&
      range.toString() === rangeText &&
      ![...editor.querySelectorAll('[contenteditable="false"]')].some((node) => range.intersectsNode(node));
  }
  if (!editor || !valid()) throw new Error(stale);
  editor.focus({ preventScroll: true });
  if (!valid()) throw new Error(stale);
  const active = document.getSelection();
  if (!active) throw new Error(unsupported);
  active.removeAllRanges();
  active.addRange(range);
  const inserted = document.execCommand('insertText', false, text);
  if (inserted && (editor.innerText !== editorText || selection.text === text)) return;
  if (!valid()) throw new Error(stale);
  const event = new InputEvent('beforeinput', { bubbles: true, composed: true, cancelable: true,
    inputType: 'insertReplacementText', data: text });
  if (!editor.dispatchEvent(event)) throw new Error(unsupported);
  if (!valid()) throw new Error(stale);
  const fragment = document.createDocumentFragment();
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (index) fragment.append(document.createElement('br'));
    fragment.append(document.createTextNode(line));
  }
  const last = fragment.lastChild!;
  range.deleteContents();
  range.insertNode(fragment);
  active.collapse(last, last.textContent?.length ?? 0);
  editor.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true,
    inputType: 'insertReplacementText', data: text }));
}

export function selectionRect(selection: TextSelection, shadow: ShadowRoot): DOMRect {
  if (selection.kind === 'range') {
    const end = selection.range.cloneRange();
    end.collapse(false);
    const rect = end.getBoundingClientRect();
    return rect.height ? rect : selection.rect;
  }

  const { field, end, value } = selection;
  const rect = field.getBoundingClientRect();
  if (value.length > 100_000 || !rect.width) return rect;

  const mirror = document.createElement('div');
  const computed = getComputedStyle(field);
  for (const property of [
    'font', 'font-kerning', 'font-feature-settings', 'letter-spacing', 'word-spacing',
    'text-transform', 'text-indent', 'text-align', 'line-height', 'direction',
    'tab-size', 'overflow-wrap', 'word-break', 'padding',
  ]) mirror.style.setProperty(property, computed.getPropertyValue(property));
  Object.assign(mirror.style, {
    position: 'fixed', visibility: 'hidden', pointerEvents: 'none',
    left: rect.left + field.clientLeft + 'px', top: rect.top + field.clientTop + 'px',
    width: field.clientWidth + 'px', height: field.clientHeight + 'px', overflow: 'hidden',
    whiteSpace: field instanceof HTMLTextAreaElement && field.wrap !== 'off' ? 'pre-wrap' : 'pre',
  });
  const marker = document.createElement('span');
  marker.textContent = value.slice(end) || '\u200b';
  mirror.append(value.slice(0, end), marker);
  shadow.append(mirror);
  try {
    mirror.scrollLeft = field.scrollLeft;
    mirror.scrollTop = field.scrollTop;
    const caret = document.createRange();
    caret.setStart(marker.firstChild!, 0);
    caret.collapse(true);
    const point = caret.getBoundingClientRect();
    return point.height && point.top >= rect.top && point.bottom <= rect.bottom + 2 ? point : rect;
  } finally {
    mirror.remove();
  }
}
