/** canvas/toast.mjs — short on-screen messages, with an optional action button. */

let _el = null, _timer = null;

export function hideToast() {
  clearTimeout(_timer);
  _el?.classList.remove('toast-open');
}

/**
 * @param {string} message
 * @param {{ kind?: 'info'|'error', action?: { label: string, run: () => void }, ms?: number }} [opts]
 */
export function toast(message, { kind = 'info', action = null, ms = action ? 12000 : 4500 } = {}) {
  if (!_el) {
    _el = document.createElement('div');
    _el.id = 'toast';
    _el.setAttribute('role', 'status');
    _el.setAttribute('aria-live', 'polite');
    document.body.appendChild(_el);
  }
  _el.className = `toast toast-${kind}`;
  const text = document.createElement('span');
  text.textContent = message;
  _el.replaceChildren(text);
  if (action) {
    const btn = document.createElement('button');
    btn.textContent = action.label;
    btn.addEventListener('click', () => { hideToast(); action.run(); });
    _el.appendChild(btn);
  }
  const close = document.createElement('button');
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Dismiss message');
  close.addEventListener('click', hideToast);
  _el.appendChild(close);
  _el.classList.add('toast-open');
  clearTimeout(_timer);
  _timer = setTimeout(hideToast, ms);
}
