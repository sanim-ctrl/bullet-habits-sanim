import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getAllHabits,
  getAllRecords,
  getAllTodos,
  getMeta,
  saveHabit,
  saveTodo,
  setRecord,
} from '../src/js/db.js';
import { clampMonth, formatMonthYear } from '../src/js/state.js';

vi.mock('chart.js/auto', () => {
  return {
    default: class MockChart {
      constructor() {}
      destroy() {}
    },
  };
});

async function waitForSelector(selector, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const el = document.querySelector(selector);
    if (el) return el;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`Timed out waiting for ${selector}`);
}

async function waitForCondition(predicate, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await predicate()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('Timed out waiting for condition');
}

async function bootApp() {
  vi.resetModules();
  document.body.innerHTML = '<div id="app"></div>';
  await import('../src/js/main.js');
  await waitForSelector('.tracker-table');
}

function getCurrentMonthDate(dayNum) {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(dayNum).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function submitPromptDialog(value) {
  const dialog = await waitForSelector('.dialog-panel[role="dialog"]');
  const input = dialog.querySelector('#dialog-input');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  dialog.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await waitForCondition(() => !document.querySelector('.dialog-panel'));
}

async function confirmDialog() {
  const dialog = await waitForSelector('.dialog-panel[role="dialog"]');
  dialog.querySelector('.dialog-confirm').click();
  await waitForCondition(() => !document.querySelector('.dialog-panel'));
}

async function cancelDialog() {
  const dialog = await waitForSelector('.dialog-panel[role="dialog"]');
  dialog.querySelector('.dialog-cancel').click();
  await waitForCondition(() => !document.querySelector('.dialog-panel'));
}

describe('BulletHabits UI operations, dialogs, seeding, and backup flows', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    document.querySelectorAll('.dialog-backdrop').forEach((el) => el.remove());
    vi.restoreAllMocks();
  });

  it('seeds sample habits only on first initialization and does not recreate them after deleting all habits', async () => {
    await bootApp();

    const seededNames = Array.from(document.querySelectorAll('.habit-name')).map((el) =>
      el.textContent.trim()
    );
    expect(seededNames).toEqual(['Read 20 min', 'Exercise', 'Drink water', 'Journal']);
    expect(await getMeta('seeded')).toBe(true);

    while (document.querySelector('[data-action="delete-habit"]')) {
      const btn = document.querySelector('[data-action="delete-habit"]');
      const id = btn.getAttribute('data-id');
      btn.click();
      await confirmDialog();
      await waitForCondition(() => !document.querySelector(`[data-action="delete-habit"][data-id="${id}"]`));
    }

    expect(await getAllHabits()).toEqual([]);
    expect(document.querySelector('.meta-pill')?.textContent?.trim()).toBe('0 habits');

    // Simulate page reload on the same IndexedDB instance
    await bootApp();
    expect(await getAllHabits()).toEqual([]);
    expect(document.querySelectorAll('.habit-name')).toHaveLength(0);
    expect(document.querySelector('.empty-hint')?.textContent?.trim()).toBe(
      'No habits yet. Add one to start your log.'
    );
  });

  it('does not seed samples when habits or todos already exist', async () => {
    await saveHabit({ id: 'existing-h1', name: 'Existing Habit', createdAt: 100 });
    await saveTodo({ id: 'existing-t1', text: 'Existing Todo', done: false, createdAt: 100 });

    await bootApp();

    const names = Array.from(document.querySelectorAll('.habit-name')).map((el) =>
      el.textContent.trim()
    );
    expect(names).toEqual(['Existing Habit']);
    expect(await getMeta('seeded')).toBe(true);
  });

  it('supports adding, renaming, deleting habits via custom dialogs and toggling daily cell status', async () => {
    await saveHabit({ id: 'h-init', name: 'Anchor Habit', createdAt: 100 });
    await bootApp();

    // Add habit via custom prompt dialog
    document.getElementById('add-habit-btn').click();
    await submitPromptDialog('Morning Walk');
    await waitForCondition(() =>
      Array.from(document.querySelectorAll('.habit-name')).some(
        (el) => el.textContent.trim() === 'Morning Walk'
      )
    );

    const walkHabit = (await getAllHabits()).find((h) => h.name === 'Morning Walk');
    expect(walkHabit).toBeTruthy();

    // Rename habit: verify current value is prefilled, then submit new name
    document.querySelector(`[data-action="rename-habit"][data-id="${walkHabit.id}"]`).click();
    const renameDialog = await waitForSelector('.dialog-panel[role="dialog"]');
    expect(renameDialog.querySelector('#dialog-input').value).toBe('Morning Walk');
    await submitPromptDialog('Evening Walk');
    await waitForCondition(() =>
      Array.from(document.querySelectorAll('.habit-name')).some(
        (el) => el.textContent.trim() === 'Evening Walk'
      )
    );
    expect((await getAllHabits()).find((h) => h.id === walkHabit.id)?.name).toBe('Evening Walk');

    // Toggle daily status: none -> done -> missed -> none
    const ds = getCurrentMonthDate(5);
    const cellSelector = `[data-habit="${walkHabit.id}"][data-date="${ds}"]`;

    expect(document.querySelector(`${cellSelector} .cell-mark`).textContent.trim()).toBe('');

    document.querySelector(cellSelector).click();
    await waitForCondition(
      () => document.querySelector(`${cellSelector} .cell-mark`)?.textContent?.trim() === '●'
    );
    expect((await getAllRecords()).find((r) => r.habitId === walkHabit.id && r.date === ds)?.status).toBe(
      'done'
    );

    document.querySelector(cellSelector).click();
    await waitForCondition(
      () => document.querySelector(`${cellSelector} .cell-mark`)?.textContent?.trim() === '✕'
    );
    expect((await getAllRecords()).find((r) => r.habitId === walkHabit.id && r.date === ds)?.status).toBe(
      'missed'
    );

    document.querySelector(cellSelector).click();
    await waitForCondition(
      () => document.querySelector(`${cellSelector} .cell-mark`)?.textContent?.trim() === ''
    );
    expect((await getAllRecords()).find((r) => r.habitId === walkHabit.id && r.date === ds)).toBeUndefined();

    // Mark done again, cancel delete first, then confirm delete and verify cascade cleanup
    document.querySelector(cellSelector).click();
    await waitForCondition(
      () => document.querySelector(`${cellSelector} .cell-mark`)?.textContent?.trim() === '●'
    );

    document.querySelector(`[data-action="delete-habit"][data-id="${walkHabit.id}"]`).click();
    const delDialog = await waitForSelector('.dialog-panel[role="dialog"]');
    expect(delDialog.textContent).toContain('Evening Walk');
    expect(delDialog.querySelector('.btn-danger')).toBeTruthy();
    await cancelDialog();
    expect((await getAllHabits()).map((h) => h.name)).toContain('Evening Walk');

    document.querySelector(`[data-action="delete-habit"][data-id="${walkHabit.id}"]`).click();
    await confirmDialog();
    await waitForCondition(
      () => !document.querySelector(`[data-action="delete-habit"][data-id="${walkHabit.id}"]`)
    );

    expect((await getAllHabits()).map((h) => h.id)).toEqual(['h-init']);
    expect((await getAllRecords()).filter((r) => r.habitId === walkHabit.id)).toEqual([]);
  });

  it('validates empty prompt input, supports Escape/Cancel/focus restoration, and traps background interaction', async () => {
    await saveHabit({ id: 'h1', name: 'Journal', createdAt: 100 });
    await bootApp();

    const addBtn = document.getElementById('add-habit-btn');
    addBtn.focus();
    addBtn.click();

    const dialog = await waitForSelector('.dialog-panel[role="dialog"]');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('dialog-title');
    expect(document.getElementById('dialog-title')?.textContent).toBe('Add habit');
    expect(document.getElementById('app').getAttribute('aria-hidden')).toBe('true');
    expect(document.getElementById('app').inert).toBe(true);

    const input = dialog.querySelector('#dialog-input');
    expect(document.activeElement).toBe(input);

    // Submitting whitespace shows validation error and keeps dialog open
    input.value = '   ';
    dialog.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const validation = dialog.querySelector('#dialog-validation');
    expect(validation.hidden).toBe(false);
    expect(validation.textContent).toMatch(/enter a habit name/i);
    expect(input.getAttribute('aria-invalid')).toBe('true');

    // Escape closes dialog and restores focus to trigger button + clears background inert
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await waitForCondition(() => !document.querySelector('.dialog-panel'));
    expect(document.getElementById('app').hasAttribute('aria-hidden')).toBe(false);
    expect(document.getElementById('app').inert).toBe(false);
    expect(document.activeElement).toBe(addBtn);
    expect((await getAllHabits()).map((h) => h.name)).toEqual(['Journal']);

    // Tab cycles inside dialog without escaping to background
    const renameBtn = document.querySelector('[data-action="rename-habit"][data-id="h1"]');
    renameBtn.focus();
    renameBtn.click();
    const renameDialog = await waitForSelector('.dialog-panel[role="dialog"]');
    const cancelBtn = renameDialog.querySelector('.dialog-cancel');
    const confirmBtn = renameDialog.querySelector('.dialog-confirm');

    confirmBtn.focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(document.activeElement).toBe(renameDialog.querySelector('#dialog-input'));

    renameDialog.querySelector('#dialog-input').focus();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    expect(document.activeElement).toBe(confirmBtn);

    cancelBtn.click();
    await waitForCondition(() => !document.querySelector('.dialog-panel'));
    expect(document.activeElement).toBe(renameBtn);
  });

  it('supports adding, toggling, and deleting To-Do tasks and persists across reload', async () => {
    await saveHabit({ id: 'h1', name: 'Anchor', createdAt: 100 });
    await bootApp();

    document.querySelector('[data-nav="todo"]').click();
    await waitForSelector('#todo-form');

    const input = document.getElementById('todo-input');
    input.value = 'Buy ink pen';
    document.getElementById('todo-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

    await waitForCondition(() =>
      Array.from(document.querySelectorAll('.todo-text')).some(
        (el) => el.textContent.trim() === 'Buy ink pen'
      )
    );
    expect(document.querySelector('.meta-pill')?.textContent?.trim()).toBe('1 open');

    const checkbox = document.querySelector('[data-action="toggle-todo"]');
    const todoId = checkbox.getAttribute('data-id');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));

    await waitForCondition(() =>
      document.querySelector(`.todo-item[data-id="${todoId}"]`)?.classList.contains('is-done')
    );
    expect(document.querySelector('.meta-pill')?.textContent?.trim()).toBe('0 open');
    expect((await getAllTodos())[0].done).toBe(true);

    // Reload and confirm todo state persists
    await bootApp();
    document.querySelector('[data-nav="todo"]').click();
    await waitForSelector('#todo-list');
    expect(document.querySelector(`.todo-item[data-id="${todoId}"]`)?.classList.contains('is-done')).toBe(
      true
    );

    // Delete task
    document.querySelector(`[data-action="delete-todo"][data-id="${todoId}"]`).click();
    await waitForCondition(() => !document.querySelector(`.todo-item[data-id="${todoId}"]`));
    expect(await getAllTodos()).toEqual([]);
  });

  it('exports valid JSON backup and imports valid backups via custom confirm dialog while rejecting invalid backups', async () => {
    await saveHabit({ id: 'h1', name: 'Existing', createdAt: 100 });
    await bootApp();

    // Test export backup trigger
    let capturedBlob = null;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob) => {
      capturedBlob = blob;
      return 'blob:mock-url';
    });
    URL.revokeObjectURL = vi.fn();
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    document.getElementById('export-backup-btn').click();
    await waitForCondition(() => capturedBlob !== null && anchorClickSpy.mock.calls.length > 0);
    const exportedText = await capturedBlob.text();
    const exportedJson = JSON.parse(exportedText);
    expect(exportedJson.format).toBe('bullethabits-backup');
    expect(exportedJson.data.habits.map((h) => h.name)).toEqual(['Existing']);

    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    anchorClickSpy.mockRestore();

    // Test invalid backup import via file input
    const badBackup = {
      format: 'bullethabits-backup',
      version: 1,
      data: {
        habits: [{ id: 'bad-h', name: 'Bad Habit', createdAt: 100 }],
        records: [{ habitId: 'bad-h', date: '2026-02-29', month: '2026-02', status: 'done' }],
        todos: [],
      },
    };
    const importInput = document.getElementById('import-backup-input');
    const badFile = new File([JSON.stringify(badBackup)], 'bad.json', { type: 'application/json' });
    Object.defineProperty(importInput, 'files', { configurable: true, value: [badFile] });
    importInput.dispatchEvent(new Event('change'));

    const errBanner = await waitForSelector('.error-banner[role="alert"]');
    expect(errBanner.textContent).toMatch(/Import failed:/);
    expect((await getAllHabits()).map((h) => h.name)).toEqual(['Existing']);

    // Test valid backup import via file input + custom confirm dialog
    const ds = getCurrentMonthDate(10);
    const validBackup = {
      format: 'bullethabits-backup',
      version: 1,
      data: {
        habits: [{ id: 'imp-h1', name: 'Imported Reading', createdAt: 200 }],
        records: [{ habitId: 'imp-h1', date: ds, month: ds.slice(0, 7), status: 'done' }],
        todos: [{ id: 'imp-t1', text: 'Imported Todo', done: false, createdAt: 200 }],
      },
    };
    vi.spyOn(window, 'alert').mockImplementation(() => {});

    const validFile = new File([JSON.stringify(validBackup)], 'valid.json', {
      type: 'application/json',
    });
    const freshInput = document.getElementById('import-backup-input');
    Object.defineProperty(freshInput, 'files', { configurable: true, value: [validFile] });
    freshInput.dispatchEvent(new Event('change'));

    await confirmDialog();

    await waitForCondition(() =>
      Array.from(document.querySelectorAll('.habit-name')).some(
        (el) => el.textContent.trim() === 'Imported Reading'
      )
    );
    expect(document.querySelector('.error-banner')).toBeNull();
    expect(
      document.querySelector(`[data-habit="imp-h1"][data-date="${ds}"] .cell-mark`)?.textContent?.trim()
    ).toBe('●');
    expect((await getAllTodos()).map((t) => t.text)).toEqual(['Imported Todo']);
  });

  it('jumps back to the current month from previous and future months via Today while preserving records', async () => {
    const now = new Date();
    const currentMonthDate = new Date(now.getFullYear(), now.getMonth(), 1);
    const currentLabel = formatMonthYear(currentMonthDate);
    const prevMonthLabel = formatMonthYear(clampMonth(currentMonthDate, -1));
    const twoBackLabel = formatMonthYear(clampMonth(currentMonthDate, -2));
    const nextMonthLabel = formatMonthYear(clampMonth(currentMonthDate, 1));

    const currentDs = getCurrentMonthDate(3);
    const prevDateObj = clampMonth(currentMonthDate, -1);
    const prevYm = `${prevDateObj.getFullYear()}-${String(prevDateObj.getMonth() + 1).padStart(2, '0')}`;
    const prevDs = `${prevYm}-04`;

    await saveHabit({ id: 'h1', name: 'Read', createdAt: 100 });
    await setRecord({
      key: `h1__${currentDs}`,
      habitId: 'h1',
      date: currentDs,
      month: currentDs.slice(0, 7),
      status: 'done',
    });
    await setRecord({
      key: `h1__${prevDs}`,
      habitId: 'h1',
      date: prevDs,
      month: prevYm,
      status: 'missed',
    });

    await bootApp();

    const todayBtn = document.getElementById('today-month-btn');
    expect(todayBtn).toBeTruthy();
    expect(todayBtn.textContent.trim()).toBe('Today');
    expect(todayBtn.getAttribute('aria-label')).toBe('Jump to current month');
    expect(todayBtn.classList.contains('is-current')).toBe(true);
    expect(document.querySelector('.month-label')?.textContent?.trim()).toBe(currentLabel);

    // Clicking Today when already on current month does nothing
    const headerBefore = document.querySelector('.site-header');
    todayBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    expect(document.querySelector('.site-header')).toBe(headerBefore);
    expect(document.querySelector('.month-label')?.textContent?.trim()).toBe(currentLabel);

    // Navigate back 2 months, verify label & records, then click Today
    document.getElementById('prev-month').click();
    await waitForCondition(
      () => document.querySelector('.month-label')?.textContent?.trim() === prevMonthLabel
    );
    expect(
      document.querySelector(`[data-habit="h1"][data-date="${prevDs}"] .cell-mark`)?.textContent?.trim()
    ).toBe('✕');

    document.getElementById('prev-month').click();
    await waitForCondition(
      () => document.querySelector('.month-label')?.textContent?.trim() === twoBackLabel
    );
    expect(document.getElementById('today-month-btn').classList.contains('is-current')).toBe(false);

    document.getElementById('today-month-btn').click();
    await waitForCondition(
      () => document.querySelector('.month-label')?.textContent?.trim() === currentLabel
    );
    expect(document.getElementById('today-month-btn').classList.contains('is-current')).toBe(true);
    expect(
      document.querySelector(`[data-habit="h1"][data-date="${currentDs}"] .cell-mark`)?.textContent?.trim()
    ).toBe('●');

    // Navigate forward 1 month, then click Today
    document.getElementById('next-month').click();
    await waitForCondition(
      () => document.querySelector('.month-label')?.textContent?.trim() === nextMonthLabel
    );
    expect(document.getElementById('today-month-btn').classList.contains('is-current')).toBe(false);

    document.getElementById('today-month-btn').click();
    await waitForCondition(
      () => document.querySelector('.month-label')?.textContent?.trim() === currentLabel
    );
    expect(
      document.querySelector(`[data-habit="h1"][data-date="${currentDs}"] .cell-mark`)?.textContent?.trim()
    ).toBe('●');

    // Verify all IndexedDB records remain unchanged
    const allRecs = await getAllRecords();
    expect(allRecs).toHaveLength(2);
    expect(allRecs.find((r) => r.date === currentDs)?.status).toBe('done');
    expect(allRecs.find((r) => r.date === prevDs)?.status).toBe('missed');
  });

  it('edits To-Do tasks via custom dialog, validates empty text, preserves completion status, and persists after reload', async () => {
    await saveHabit({ id: 'h1', name: 'Anchor', createdAt: 100 });
    await saveTodo({ id: 't1', text: 'Incomplete Task', done: false, createdAt: 100 });
    await saveTodo({ id: 't2', text: 'Completed Task', done: true, createdAt: 200 });
    await bootApp();

    document.querySelector('[data-nav="todo"]').click();
    await waitForSelector('#todo-list');

    // Cancel edit keeps original text
    const editIncompleteBtn = document.querySelector('[data-action="edit-todo"][data-id="t1"]');
    expect(editIncompleteBtn.getAttribute('aria-label')).toBe('Edit task: Incomplete Task');
    editIncompleteBtn.click();
    const cancelPrompt = await waitForSelector('.dialog-panel[role="dialog"]');
    expect(cancelPrompt.querySelector('#dialog-input').value).toBe('Incomplete Task');
    await cancelDialog();
    expect(document.querySelector('.todo-item[data-id="t1"] .todo-text')?.textContent?.trim()).toBe(
      'Incomplete Task'
    );

    // Rejects empty/whitespace edit
    document.querySelector('[data-action="edit-todo"][data-id="t2"]').click();
    const emptyPrompt = await waitForSelector('.dialog-panel[role="dialog"]');
    const dialogInput = emptyPrompt.querySelector('#dialog-input');
    expect(dialogInput.value).toBe('Completed Task');
    dialogInput.value = '   ';
    emptyPrompt.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(emptyPrompt.querySelector('#dialog-validation').hidden).toBe(false);
    expect(emptyPrompt.querySelector('#dialog-validation').textContent).toMatch(/cannot be empty/i);

    // Edit completed task with valid text -> updates UI immediately and preserves done: true
    await submitPromptDialog('Completed Task Updated');
    await waitForCondition(
      () =>
        document.querySelector('.todo-item[data-id="t2"] .todo-text')?.textContent?.trim() ===
        'Completed Task Updated'
    );
    expect(document.querySelector('.todo-item[data-id="t2"]')?.classList.contains('is-done')).toBe(
      true
    );

    // Edit incomplete task -> preserves done: false
    document.querySelector('[data-action="edit-todo"][data-id="t1"]').click();
    await submitPromptDialog('Incomplete Task Updated');
    await waitForCondition(
      () =>
        document.querySelector('.todo-item[data-id="t1"] .todo-text')?.textContent?.trim() ===
        'Incomplete Task Updated'
    );
    expect(document.querySelector('.todo-item[data-id="t1"]')?.classList.contains('is-done')).toBe(
      false
    );

    // Reload and confirm persistence & preserved completion status
    await bootApp();
    document.querySelector('[data-nav="todo"]').click();
    await waitForSelector('#todo-list');
    expect(document.querySelector('.todo-item[data-id="t1"] .todo-text')?.textContent?.trim()).toBe(
      'Incomplete Task Updated'
    );
    expect(document.querySelector('.todo-item[data-id="t1"]')?.classList.contains('is-done')).toBe(
      false
    );
    expect(document.querySelector('.todo-item[data-id="t2"] .todo-text')?.textContent?.trim()).toBe(
      'Completed Task Updated'
    );
    expect(document.querySelector('.todo-item[data-id="t2"]')?.classList.contains('is-done')).toBe(
      true
    );

    const dbTodos = await getAllTodos();
    expect(dbTodos.find((t) => t.id === 't1')).toMatchObject({
      text: 'Incomplete Task Updated',
      done: false,
    });
    expect(dbTodos.find((t) => t.id === 't2')).toMatchObject({
      text: 'Completed Task Updated',
      done: true,
    });
  });

  it('disables Clear completed when none are done and clears only completed tasks after confirmation', async () => {
    await saveHabit({ id: 'h1', name: 'Anchor', createdAt: 100 });
    await saveTodo({ id: 't1', text: 'Open One', done: false, createdAt: 100 });
    await bootApp();

    document.querySelector('[data-nav="todo"]').click();
    await waitForSelector('#clear-completed-btn');

    // Disabled when no completed tasks exist
    const clearBtnNone = document.getElementById('clear-completed-btn');
    expect(clearBtnNone.disabled).toBe(true);
    expect(clearBtnNone.getAttribute('aria-disabled')).toBe('true');

    // Add two completed tasks via DB/toggle and test Clear completed
    const cb1 = document.querySelector('[data-action="toggle-todo"][data-id="t1"]');
    cb1.checked = true;
    cb1.dispatchEvent(new Event('change', { bubbles: true }));
    await waitForCondition(() =>
      document.querySelector('.todo-item[data-id="t1"]')?.classList.contains('is-done')
    );

    // Add an incomplete task and a second completed task
    const todoInput = document.getElementById('todo-input');
    todoInput.value = 'Keep Me Open';
    document.getElementById('todo-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitForCondition(() =>
      Array.from(document.querySelectorAll('.todo-text')).some((el) => el.textContent.trim() === 'Keep Me Open')
    );

    const todoInput2 = document.getElementById('todo-input');
    todoInput2.value = 'Clear Me Too';
    document.getElementById('todo-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitForCondition(() =>
      Array.from(document.querySelectorAll('.todo-text')).some((el) => el.textContent.trim() === 'Clear Me Too')
    );

    const secondDone = (await getAllTodos()).find((t) => t.text === 'Clear Me Too');
    const cb2 = document.querySelector(`[data-action="toggle-todo"][data-id="${secondDone.id}"]`);
    cb2.checked = true;
    cb2.dispatchEvent(new Event('change', { bubbles: true }));
    await waitForCondition(() =>
      document.querySelector(`.todo-item[data-id="${secondDone.id}"]`)?.classList.contains('is-done')
    );

    const clearBtn = document.getElementById('clear-completed-btn');
    expect(clearBtn.disabled).toBe(false);
    expect(clearBtn.textContent.trim()).toBe('Clear completed (2)');

    // Cancel confirmation leaves all 3 tasks intact
    clearBtn.click();
    const dlgCancel = await waitForSelector('.dialog-panel[role="dialog"]');
    expect(dlgCancel.textContent).toContain('Delete 2 completed tasks?');
    expect(dlgCancel.querySelector('.btn-danger')).toBeTruthy();
    await cancelDialog();
    expect(await getAllTodos()).toHaveLength(3);

    // Confirm deletion removes only the 2 completed tasks
    document.getElementById('clear-completed-btn').click();
    await confirmDialog();
    await waitForCondition(() => document.querySelectorAll('.todo-item').length === 1);

    const remainingText = Array.from(document.querySelectorAll('.todo-text')).map((el) =>
      el.textContent.trim()
    );
    expect(remainingText).toEqual(['Keep Me Open']);
    expect(document.getElementById('clear-completed-btn').disabled).toBe(true);
    expect((await getAllTodos()).map((t) => t.text)).toEqual(['Keep Me Open']);
  });

  it('configures responsive equal-width habit columns capped at 6 visible columns and recalculates when adding habits', async () => {
    const checkGridVars = async (count, expectedVisible) => {
      for (let i = 0; i < count; i++) {
        await saveHabit({ id: `col-h-${count}-${i}`, name: `Habit ${i + 1}`, createdAt: 100 + i });
      }
      await bootApp();
      const table = document.querySelector('.tracker-table');
      expect(table.style.getPropertyValue('--habit-count')).toBe(String(count));
      expect(table.style.getPropertyValue('--visible-cols')).toBe(String(expectedVisible));
      expect(document.querySelectorAll('thead .col-habit')).toHaveLength(count);
    };

    // 1 habit -> 1 visible column
    await checkGridVars(1, 1);

    // Add a 2nd and 3rd habit dynamically via UI -> recalculates --habit-count and --visible-cols
    document.getElementById('add-habit-btn').click();
    await submitPromptDialog('Dynamic 2');
    await waitForCondition(() => document.querySelectorAll('thead .col-habit').length === 2);
    expect(document.querySelector('.tracker-table').style.getPropertyValue('--habit-count')).toBe('2');
    expect(document.querySelector('.tracker-table').style.getPropertyValue('--visible-cols')).toBe('2');

    document.getElementById('add-habit-btn').click();
    await submitPromptDialog('Dynamic 3');
    await waitForCondition(() => document.querySelectorAll('thead .col-habit').length === 3);
    expect(document.querySelector('.tracker-table').style.getPropertyValue('--habit-count')).toBe('3');
    expect(document.querySelector('.tracker-table').style.getPropertyValue('--visible-cols')).toBe('3');

    // Fresh DB checks for 3, 6, 7, 10 habits
    const { resetIndexedDB } = await import('./setup.js');
    resetIndexedDB();
    await checkGridVars(3, 3);

    resetIndexedDB();
    await checkGridVars(6, 6);

    resetIndexedDB();
    await checkGridVars(7, 6);

    resetIndexedDB();
    await checkGridVars(10, 6);

    // Adding an 11th habit keeps --visible-cols capped at 6 while expanding --habit-count to 11
    document.getElementById('add-habit-btn').click();
    await submitPromptDialog('Habit 11');
    await waitForCondition(() => document.querySelectorAll('thead .col-habit').length === 11);
    const table11 = document.querySelector('.tracker-table');
    expect(table11.style.getPropertyValue('--habit-count')).toBe('11');
    expect(table11.style.getPropertyValue('--visible-cols')).toBe('6');
  });
});
