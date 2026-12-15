const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getBackgroundTargets() {
  const app = document.getElementById('app');
  return app ? [app] : [];
}

function setBackgroundInert(isInert) {
  for (const el of getBackgroundTargets()) {
    if (isInert) {
      el.setAttribute('aria-hidden', 'true');
      el.inert = true;
    } else {
      el.removeAttribute('aria-hidden');
      el.inert = false;
    }
  }
}

function createDialogShell({ title, message, detail }) {
  const backdrop = document.createElement('div');
  backdrop.className = 'dialog-backdrop';

  const panel = document.createElement('div');
  panel.className = 'dialog-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'dialog-title');

  const titleEl = document.createElement('h2');
  titleEl.id = 'dialog-title';
  titleEl.className = 'dialog-title';
  titleEl.textContent = title;
  panel.appendChild(titleEl);

  const descIds = [];
  if (message) {
    const msgEl = document.createElement('p');
    msgEl.id = 'dialog-message';
    msgEl.className = 'dialog-message';
    msgEl.textContent = message;
    panel.appendChild(msgEl);
    descIds.push(msgEl.id);
  }
  if (detail) {
    const detailEl = document.createElement('p');
    detailEl.id = 'dialog-detail';
    detailEl.className = 'dialog-detail';
    detailEl.textContent = detail;
    panel.appendChild(detailEl);
    descIds.push(detailEl.id);
  }
  if (descIds.length > 0) {
    panel.setAttribute('aria-describedby', descIds.join(' '));
  }

  backdrop.appendChild(panel);
  return { backdrop, panel };
}

function mountModal({ backdrop, panel, initialFocusEl, onCancel }) {
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  document.querySelectorAll('.dialog-backdrop').forEach((el) => el.remove());
  document.body.classList.add('dialog-open');
  setBackgroundInert(true);
  document.body.appendChild(backdrop);

  const getFocusable = () =>
    Array.from(panel.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
      (el) => !el.hasAttribute('hidden') && !el.closest('[hidden]')
    );

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
      return;
    }
    if (e.key === 'Tab') {
      const focusable = getFocusable();
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !panel.contains(document.activeElement)) {
          e.preventDefault();
          last.focus();
        }
      } else if (document.activeElement === last || !panel.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  const handleBackdropClick = (e) => {
    if (e.target === backdrop) {
      onCancel();
    }
  };

  document.addEventListener('keydown', handleKeyDown, true);
  backdrop.addEventListener('click', handleBackdropClick);

  if (initialFocusEl && typeof initialFocusEl.focus === 'function') {
    initialFocusEl.focus();
    if (initialFocusEl instanceof HTMLInputElement && initialFocusEl.value) {
      initialFocusEl.select();
    }
  }

  return function cleanup() {
    document.removeEventListener('keydown', handleKeyDown, true);
    backdrop.removeEventListener('click', handleBackdropClick);
    backdrop.remove();
    setBackgroundInert(false);
    document.body.classList.remove('dialog-open');
    if (previousFocus && previousFocus.isConnected) {
      previousFocus.focus();
    }
  };
}

/**
 * Opens an accessible in-app text prompt dialog.
 * Resolves to the trimmed string on submit, or null when cancelled.
 */
export function openPromptDialog({
  title,
  label,
  message = '',
  placeholder = '',
  initialValue = '',
  confirmText = 'Save',
  cancelText = 'Cancel',
  maxLength = 40,
  emptyError = 'Please enter a value.',
}) {
  return new Promise((resolve) => {
    const { backdrop, panel } = createDialogShell({ title, message });

    const form = document.createElement('form');
    form.className = 'dialog-form';
    form.noValidate = true;

    const fieldLabel = document.createElement('label');
    fieldLabel.className = 'dialog-label';
    fieldLabel.setAttribute('for', 'dialog-input');
    fieldLabel.textContent = label;

    const input = document.createElement('input');
    input.id = 'dialog-input';
    input.className = 'text-input dialog-input';
    input.type = 'text';
    input.maxLength = maxLength;
    input.placeholder = placeholder;
    input.value = initialValue;
    input.autocomplete = 'off';

    const errorEl = document.createElement('p');
    errorEl.id = 'dialog-validation';
    errorEl.className = 'dialog-error';
    errorEl.setAttribute('role', 'alert');
    errorEl.hidden = true;

    const actions = document.createElement('div');
    actions.className = 'dialog-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-secondary dialog-cancel';
    cancelBtn.textContent = cancelText;

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'submit';
    confirmBtn.className = 'btn-primary dialog-confirm';
    confirmBtn.textContent = confirmText;

    actions.append(cancelBtn, confirmBtn);
    form.append(fieldLabel, input, errorEl, actions);
    panel.appendChild(form);

    let finished = false;
    let cleanup = () => {};

    const finish = (value) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(value);
    };

    input.addEventListener('input', () => {
      if (!errorEl.hidden) {
        errorEl.hidden = true;
        errorEl.textContent = '';
        input.removeAttribute('aria-invalid');
      }
    });

    cancelBtn.addEventListener('click', () => finish(null));

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const trimmed = input.value.trim();
      if (!trimmed) {
        errorEl.textContent = emptyError;
        errorEl.hidden = false;
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('aria-describedby', 'dialog-validation');
        input.focus();
        return;
      }
      finish(trimmed.slice(0, maxLength));
    });

    cleanup = mountModal({
      backdrop,
      panel,
      initialFocusEl: input,
      onCancel: () => finish(null),
    });
  });
}

/**
 * Opens an accessible in-app confirmation dialog.
 * Resolves to true when confirmed, or false when cancelled.
 */
export function openConfirmDialog({
  title,
  message,
  detail = '',
  confirmText = 'Confirm',
  cancelText = 'Cancel',
  destructive = false,
}) {
  return new Promise((resolve) => {
    const { backdrop, panel } = createDialogShell({ title, message, detail });

    const actions = document.createElement('div');
    actions.className = 'dialog-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-secondary dialog-cancel';
    cancelBtn.textContent = cancelText;

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = destructive
      ? 'btn-danger dialog-confirm'
      : 'btn-primary dialog-confirm';
    confirmBtn.textContent = confirmText;

    actions.append(cancelBtn, confirmBtn);
    panel.appendChild(actions);

    let finished = false;
    let cleanup = () => {};

    const finish = (value) => {
      if (finished) return;
      finished = true;
      cleanup();
      resolve(value);
    };

    cancelBtn.addEventListener('click', () => finish(false));
    confirmBtn.addEventListener('click', () => finish(true));

    cleanup = mountModal({
      backdrop,
      panel,
      initialFocusEl: destructive ? cancelBtn : confirmBtn,
      onCancel: () => finish(false),
    });
  });
}
