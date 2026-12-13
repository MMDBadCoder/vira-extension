export function element<K extends keyof HTMLElementTagNameMap>(
  tag: K, text = '', className = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

export function button(text: string, action: () => void, className = '') {
  const node = element('button', text, className);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

export function field(label: string, control: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) {
  const wrapper = element('label', '', 'field');
  wrapper.append(element('span', label), control);
  return wrapper;
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'عملیات انجام نشد.';
}
