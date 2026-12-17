import '../css/style.css';
import Chart from 'chart.js/auto';
import { registerSW } from 'virtual:pwa-register';
import {
  getAllHabits,
  saveHabit,
  deleteHabit,
  getRecordsForMonth,
  setRecord,
  deleteRecord,
  makeRecordKey,
  getAllRecords,
  getAllTodos,
  saveTodo,
  deleteTodo,
  deleteTodos,
  getBackupPayload,
  validateBackupPayload,
  mergeBackupData,
  getMeta,
  setMeta,
} from './db.js';
import {
  uid,
  monthKeyFromDate,
  daysInMonth,
  dateStr,
  formatMonthYear,
  clampMonth,
  isSameMonth,
  startOfWeekMonday,
  endOfWeekSunday,
  parseDateStr,
} from './state.js';
import { openConfirmDialog, openPromptDialog } from './dialog.js';

const app = document.querySelector('#app');

const state = {
  view: 'home', // 'home' | 'todo'
  currentMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  habits: [],
  monthRecords: [], // records for current month
  allRecords: [], // for stats/weekly chart
  todos: [],
  weeklyChart: null,
  errorMessage: null,
};

const SEEDED_META_KEY = 'seeded';

function formatErrorDetail(err) {
  const msg = err && err.message ? String(err.message).trim() : '';
  return msg ? ` (${msg})` : '';
}

function showError(message, err) {
  if (err) console.error(message, err);
  state.errorMessage = `${message}${formatErrorDetail(err)}`;
  render();
}

function clearError() {
  state.errorMessage = null;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function render() {
  const scrollEl = document.getElementById('tracker-scroll');
  const trackerScrollLeft = scrollEl ? scrollEl.scrollLeft : 0;
  const monthLabel = formatMonthYear(state.currentMonth);
  app.innerHTML = `
    <div class="page">
      <header class="site-header">
        <div class="brand-block">
          <p class="eyebrow">a simple paper habit log</p>
          <h1 class="brand">Bullet<span class="hl">Habits</span></h1>
        </div>
        <nav class="main-nav" aria-label="Pages">
          <button type="button" class="nav-btn ${state.view === 'home' ? 'active' : ''}" data-nav="home" ${state.view === 'home' ? 'aria-current="page"' : ''}>Habits</button>
          <button type="button" class="nav-btn ${state.view === 'todo' ? 'active' : ''}" data-nav="todo" ${state.view === 'todo' ? 'aria-current="page"' : ''}>To-Do</button>
        </nav>
      </header>

      ${state.errorMessage ? `
        <div class="error-banner" role="alert">
          <span class="error-banner-text">${escapeHtml(state.errorMessage)}</span>
          <button class="mini-btn error-dismiss" id="dismiss-error-btn" type="button" title="Dismiss error" aria-label="Dismiss error">&#10005;</button>
        </div>
      ` : ''}

      ${state.view === 'home' ? renderHome(monthLabel) : renderTodoPage()}

      <footer class="site-footer">
        <div class="footer-left">
          <span class="footer-note">ink on paper. keep it simple.</span>
          <span class="footer-note muted">saved locally in your browser</span>
        </div>
        <div class="footer-actions" aria-label="Backup actions">
          <button class="btn-secondary" id="export-backup-btn" type="button">export backup</button>
          <button class="btn-secondary" id="import-backup-btn" type="button">import backup</button>
          <input id="import-backup-input" type="file" accept="application/json,.json" class="sr-only" aria-hidden="true" tabindex="-1" />
        </div>
      </footer>
    </div>
  `;

  bindGlobalEvents();
  bindBackupEvents();
  if (state.view === 'home') {
    bindHomeEvents();
    renderWeeklyChart();
    const newScrollEl = document.getElementById('tracker-scroll');
    if (newScrollEl && trackerScrollLeft) newScrollEl.scrollLeft = trackerScrollLeft;
  } else {
    bindTodoEvents();
  }
}

function renderHome(monthLabel) {
  const stats = computeMonthlyStats();
  const isCurrentMonth = isSameMonth(state.currentMonth, new Date());
  return `
    <section class="month-bar">
      <div class="month-nav">
        <button type="button" class="icon-btn" id="prev-month" aria-label="Previous month" title="Previous month">&#8592;</button>
        <div class="month-label-wrap">
          <p class="month-label">${escapeHtml(monthLabel)}</p>
          <p class="month-sub">track the month, one dot at a time</p>
        </div>
        <button type="button" class="icon-btn" id="next-month" aria-label="Next month" title="Next month">&#8594;</button>
        <button type="button" class="btn-secondary today-btn ${isCurrentMonth ? 'is-current' : ''}" id="today-month-btn" aria-label="Jump to current month" title="Jump to current month">Today</button>
      </div>
      <div class="month-actions">
        <button type="button" class="btn-primary" id="add-habit-btn">+ add habit</button>
      </div>
    </section>

    <section class="panel tracker-panel">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">Monthly tracker</h2>
          <p class="panel-sub">tap a cell to cycle: <span class="legend"><span class="dot-sample done"></span> done</span> <span class="legend"><span class="dot-sample missed"></span> missed</span> <span class="legend"><span class="dot-sample empty"></span> empty</span></p>
        </div>
        <div class="panel-meta">
          <span class="meta-pill">${state.habits.length} habit${state.habits.length === 1 ? '' : 's'}</span>
        </div>
      </div>
      <div class="tracker-scroll" id="tracker-scroll" tabindex="0" role="region" aria-label="Monthly habit tracker grid">
        ${renderTrackerTable()}
      </div>
      ${state.habits.length === 0 ? `<p class="empty-hint">No habits yet. Add one to start your log.</p>` : ''}
    </section>

    <section class="stats-grid">
      <div class="panel chart-panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">This week</h2>
            <p class="panel-sub">completions per day (Mon - Sun)</p>
          </div>
        </div>
        <div class="chart-wrap">
          <canvas id="weekly-chart" height="220"></canvas>
        </div>
      </div>

      <div class="panel summary-panel">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">Monthly summary</h2>
            <p class="panel-sub">based on your saved records</p>
          </div>
        </div>
        <div class="summary-cards">
          <div class="summary-card">
            <p class="summary-num hl">${stats.completionRate}%</p>
            <p class="summary-label">completion rate</p>
            <p class="summary-detail">${stats.done} done of ${stats.tracked} tracked</p>
          </div>
          <div class="summary-card">
            <p class="summary-num">${stats.done}</p>
            <p class="summary-label">completed</p>
            <p class="summary-detail">this month</p>
          </div>
          <div class="summary-card">
            <p class="summary-num missed">${stats.missed}</p>
            <p class="summary-label">missed</p>
            <p class="summary-detail">this month</p>
          </div>
          <div class="summary-card">
            <p class="summary-num">${stats.bestHabitLabel}</p>
            <p class="summary-label">most consistent</p>
            <p class="summary-detail">${stats.bestHabitDetail}</p>
          </div>
        </div>
        <div class="habit-breakdown">
          <h3 class="breakdown-title">Per-habit (this month)</h3>
          ${renderHabitBreakdown()}
        </div>
      </div>
    </section>
  `;
}

function renderTrackerTable() {
  const year = state.currentMonth.getFullYear();
  const month = state.currentMonth.getMonth();
  const dim = daysInMonth(year, month);
  const today = new Date();
  const isCurrentMonth = today.getFullYear() === year && today.getMonth() === month;
  const todayDay = today.getDate();

  const recordMap = new Map();
  for (const r of state.monthRecords) {
    recordMap.set(r.key, r.status);
  }

  // Build header row
  let headerCells = `<th class="col-day sticky-col">Day</th>`;
  for (const habit of state.habits) {
    headerCells += `
      <th class="col-habit">
        <div class="habit-head">
          <span class="habit-name" title="${escapeHtml(habit.name)}">${escapeHtml(habit.name)}</span>
          <span class="habit-actions">
            <button type="button" class="mini-btn" data-action="rename-habit" data-id="${habit.id}" title="Rename ${escapeHtml(habit.name)}" aria-label="Rename ${escapeHtml(habit.name)}">&#9998;</button>
            <button type="button" class="mini-btn danger" data-action="delete-habit" data-id="${habit.id}" title="Delete ${escapeHtml(habit.name)}" aria-label="Delete ${escapeHtml(habit.name)}">&#10005;</button>
          </span>
        </div>
      </th>`;
  }
  if (state.habits.length === 0) {
    headerCells += `<th class="col-habit empty-col">Your habits will appear here</th>`;
  }

  let rows = '';
  for (let day = 1; day <= dim; day++) {
    const ds = dateStr(year, month, day);
    const isToday = isCurrentMonth && day === todayDay;
    const dateObj = new Date(year, month, day);
    const weekday = dateObj.toLocaleDateString('en-US', { weekday: 'short' }).toLowerCase();
    let cells = `
      <td class="col-day sticky-col ${isToday ? 'is-today' : ''}">
        <span class="day-num">${day}</span>
        <span class="day-week">${weekday}</span>
      </td>`;

    for (const habit of state.habits) {
      const key = makeRecordKey(habit.id, ds);
      const status = recordMap.get(key) || 'none'; // none | done | missed
      const symbol = status === 'done' ? '●' : status === 'missed' ? '✕' : '';
      const statusClass = status === 'done' ? 'status-done' : status === 'missed' ? 'status-missed' : 'status-none';
      const aria = status === 'done' ? 'completed' : status === 'missed' ? 'missed' : 'untracked';
      cells += `
        <td class="cell ${statusClass} ${isToday ? 'is-today-col' : ''}">
          <button type="button" class="cell-btn" data-action="toggle-cell" data-habit="${habit.id}" data-date="${ds}" aria-label="${escapeHtml(habit.name)} ${ds} ${aria}" title="${aria}">
            <span class="cell-mark">${symbol}</span>
          </button>
        </td>`;
    }

    if (state.habits.length === 0) {
      cells += `<td class="cell empty-col-cell"></td>`;
    }

    rows += `<tr class="${isToday ? 'today-row' : ''}">${cells}</tr>`;
  }

  const habitCount = Math.max(state.habits.length, 1);
  const visibleCols = Math.min(habitCount, 6);
  const compactCols = state.habits.length >= 4;

  return `
    <table class="tracker-table" style="--habit-count: ${habitCount}; --visible-cols: ${visibleCols};" data-habit-count="${state.habits.length}" ${compactCols ? 'data-compact-cols="true"' : ''}>
      <thead>
        <tr>${headerCells}</tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;
}

function renderHabitBreakdown() {
  if (state.habits.length === 0) {
    return `<p class="muted small">Add habits to see per-habit stats.</p>`;
  }
  const year = state.currentMonth.getFullYear();
  const month = state.currentMonth.getMonth();
  const dim = daysInMonth(year, month);
  const recordMap = new Map();
  for (const r of state.monthRecords) recordMap.set(r.key, r.status);

  return `
    <ul class="breakdown-list">
      ${state.habits.map((habit) => {
        let done = 0;
        let missed = 0;
        for (let d = 1; d <= dim; d++) {
          const key = makeRecordKey(habit.id, dateStr(year, month, d));
          const s = recordMap.get(key);
          if (s === 'done') done++;
          else if (s === 'missed') missed++;
        }
        const tracked = done + missed;
        const pct = tracked === 0 ? 0 : Math.round((done / tracked) * 100);
        return `
          <li class="breakdown-item">
            <div class="breakdown-top">
              <span class="breakdown-name">${escapeHtml(habit.name)}</span>
              <span class="breakdown-pct">${pct}%</span>
            </div>
            <div class="breakdown-bar">
              <span class="breakdown-fill" style="width:${pct}%"></span>
            </div>
            <div class="breakdown-meta">
              <span class="muted small">${done} done · <span class="missed-text">${missed} missed</span> · ${tracked} tracked</span>
            </div>
          </li>`;
      }).join('')}
    </ul>
  `;
}

function renderTodoPage() {
  const remaining = state.todos.filter((t) => !t.done).length;
  const completedCount = state.todos.length - remaining;
  return `
    <section class="panel todo-panel">
      <div class="panel-head">
        <div>
          <h2 class="panel-title">To-Do list</h2>
          <p class="panel-sub">a separate page for quick tasks. nothing fancy.</p>
        </div>
        <div class="panel-meta todo-panel-meta">
          <span class="meta-pill">${remaining} open</span>
          <button
            type="button"
            class="btn-secondary clear-completed-btn"
            id="clear-completed-btn"
            ${completedCount === 0 ? 'disabled aria-disabled="true"' : ''}
            title="${completedCount === 0 ? 'No completed tasks to clear' : `Clear ${completedCount} completed task${completedCount === 1 ? '' : 's'}`}"
          >Clear completed${completedCount > 0 ? ` (${completedCount})` : ''}</button>
        </div>
      </div>

      <form id="todo-form" class="todo-form">
        <label class="sr-only" for="todo-input">New task</label>
        <input id="todo-input" class="text-input" type="text" maxlength="120" placeholder="write a task..." autocomplete="off" />
        <button type="submit" class="btn-primary">add</button>
      </form>

      <ul class="todo-list" id="todo-list">
        ${state.todos.length === 0 ? `<li class="todo-empty">No tasks yet. Your list is clear.</li>` : state.todos.map((t) => `
          <li class="todo-item ${t.done ? 'is-done' : ''}" data-id="${t.id}">
            <label class="todo-check">
              <input type="checkbox" data-action="toggle-todo" data-id="${t.id}" ${t.done ? 'checked' : ''} />
              <span class="todo-box" aria-hidden="true"></span>
              <span class="todo-text">${escapeHtml(t.text)}</span>
            </label>
            <div class="todo-actions">
              <button type="button" class="mini-btn" data-action="edit-todo" data-id="${t.id}" title="Edit task" aria-label="Edit task: ${escapeHtml(t.text)}">&#9998;</button>
              <button type="button" class="mini-btn danger" data-action="delete-todo" data-id="${t.id}" title="Delete task" aria-label="Delete task: ${escapeHtml(t.text)}">&#10005;</button>
            </div>
          </li>
        `).join('')}
      </ul>
    </section>
  `;
}
function bindGlobalEvents() {
  const dismissBtn = document.getElementById('dismiss-error-btn');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      clearError();
      render();
    });
  }

  app.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.getAttribute('data-nav');
      if (state.view === next) return;
      const prevView = state.view;
      try {
        if (next === 'todo') {
          await loadTodos();
        }
        state.view = next;
        clearError();
        render();
      } catch (err) {
        state.view = prevView;
        showError('Could not load page data. Please try again.', err);
      }
    });
  });
}

function bindHomeEvents() {
  const prev = document.getElementById('prev-month');
  const next = document.getElementById('next-month');
  const todayBtn = document.getElementById('today-month-btn');
  const addBtn = document.getElementById('add-habit-btn');

  async function changeMonth(delta) {
    const prevMonth = state.currentMonth;
    state.currentMonth = clampMonth(state.currentMonth, delta);
    try {
      await loadMonthRecords();
      clearError();
      render();
    } catch (err) {
      state.currentMonth = prevMonth;
      showError('Could not load records for that month.', err);
    }
  }

  async function goToCurrentMonth() {
    const now = new Date();
    const targetMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    if (isSameMonth(state.currentMonth, targetMonth)) return;
    const prevMonth = state.currentMonth;
    state.currentMonth = targetMonth;
    try {
      await loadMonthRecords();
      clearError();
      render();
    } catch (err) {
      state.currentMonth = prevMonth;
      showError('Could not load records for the current month.', err);
    }
  }

  prev.addEventListener('click', () => changeMonth(-1));
  next.addEventListener('click', () => changeMonth(1));
  todayBtn.addEventListener('click', goToCurrentMonth);

  addBtn.addEventListener('click', async () => {
    const trimmed = await openPromptDialog({
      title: 'Add habit',
      label: 'Habit name',
      placeholder: 'e.g. Read, Exercise',
      confirmText: 'Add habit',
      emptyError: 'Please enter a habit name.',
      maxLength: 40,
    });
    if (trimmed === null) return;
    const habit = {
      id: uid(),
      name: trimmed,
      createdAt: Date.now(),
    };
    try {
      await saveHabit(habit);
      state.habits.push(habit);
      clearError();
      render();
      document.getElementById('add-habit-btn')?.focus();
    } catch (err) {
      showError('Could not save the new habit.', err);
    }
  });

  // delegate tracker actions
  const tracker = document.getElementById('tracker-scroll');
  tracker.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.getAttribute('data-action');

    if (action === 'toggle-cell') {
      const habitId = btn.getAttribute('data-habit');
      const ds = btn.getAttribute('data-date');
      await toggleCell(habitId, ds);
      return;
    }

    if (action === 'rename-habit') {
      const id = btn.getAttribute('data-id');
      const habit = state.habits.find((h) => h.id === id);
      if (!habit) return;
      const trimmed = await openPromptDialog({
        title: 'Rename habit',
        label: 'Habit name',
        initialValue: habit.name,
        confirmText: 'Save',
        emptyError: 'Habit name cannot be empty.',
        maxLength: 40,
      });
      if (trimmed === null) return;
      const updated = { ...habit, name: trimmed };
      try {
        await saveHabit(updated);
        habit.name = updated.name;
        clearError();
        render();
        document.querySelector(`[data-action="rename-habit"][data-id="${id}"]`)?.focus();
      } catch (err) {
        showError('Could not rename habit.', err);
      }
      return;
    }

    if (action === 'delete-habit') {
      const id = btn.getAttribute('data-id');
      const habit = state.habits.find((h) => h.id === id);
      if (!habit) return;
      const ok = await openConfirmDialog({
        title: 'Delete habit?',
        message: `Delete "${habit.name}" and all of its tracked records?`,
        detail: 'This action cannot be undone.',
        confirmText: 'Delete habit',
        cancelText: 'Cancel',
        destructive: true,
      });
      if (!ok) return;
      try {
        await deleteHabit(id);
        state.habits = state.habits.filter((h) => h.id !== id);
        state.monthRecords = state.monthRecords.filter((r) => r.habitId !== id);
        state.allRecords = state.allRecords.filter((r) => r.habitId !== id);
        clearError();
        render();
        document.getElementById('add-habit-btn')?.focus();
      } catch (err) {
        showError('Could not delete habit.', err);
      }
    }
  });
}

async function toggleCell(habitId, ds) {
  const key = makeRecordKey(habitId, ds);
  const existing = state.monthRecords.find((r) => r.key === key);
  const currentStatus = existing ? existing.status : 'none';
  const nextStatus = currentStatus === 'none' ? 'done' : currentStatus === 'done' ? 'missed' : 'none';
  const month = ds.slice(0, 7);

  try {
    if (nextStatus === 'none') {
      await deleteRecord(key);
      state.monthRecords = state.monthRecords.filter((r) => r.key !== key);
      state.allRecords = state.allRecords.filter((r) => r.key !== key);
    } else {
      const record = { key, habitId, date: ds, month, status: nextStatus };
      await setRecord(record);
      if (existing) {
        existing.status = nextStatus;
        const inAll = state.allRecords.find((r) => r.key === key);
        if (inAll) inAll.status = nextStatus;
        else state.allRecords.push({ ...record });
      } else {
        state.monthRecords.push(record);
        state.allRecords.push({ ...record });
      }
    }

    // Update just the cell for responsiveness, but also refresh stats/chart
    // Simpler to re-render fully (small app)
    clearError();
    render();
  } catch (err) {
    showError('Could not update habit record.', err);
  }
}

function downloadBackup(payload) {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 10);
  const a = document.createElement('a');
  a.href = url;
  a.download = `bullethabits-backup-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

async function handleExportBackup() {
  try {
    const payload = await getBackupPayload();
    downloadBackup(payload);
    clearError();
  } catch (err) {
    showError('Could not export backup. Please try again.', err);
  }
}

async function handleImportBackupFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      showError('Import failed: the selected file is not valid JSON.');
      return;
    }

    const result = validateBackupPayload(parsed);
    if (!result.ok) {
      showError(`Import failed: ${result.error}`);
      return;
    }

    const { habits, records, todos } = result.data;
    const { summary } = result;
    const confirmed = await openConfirmDialog({
      title: 'Import backup?',
      message: `Habits: ${summary.habits}\nRecords: ${summary.records}\nTodos: ${summary.todos}`,
      detail: 'This will merge the backup into your current data (no existing items are deleted). Matching IDs will be updated.',
      confirmText: 'Import backup',
      cancelText: 'Cancel',
    });
    if (!confirmed) return;

    await mergeBackupData(result.data);
    await setMeta(SEEDED_META_KEY, true);
    await loadAll();
    await loadTodos();
    clearError();
    render();
    document.getElementById('import-backup-btn')?.focus();
    alert(`Backup imported successfully.\n\nHabits: ${habits.length}\nRecords: ${records.length}\nTodos: ${todos.length}`);
  } catch (err) {
    showError('Import failed due to an unexpected error. Your existing data was not cleared.', err);
  }
}

function bindBackupEvents() {
  const exportBtn = document.getElementById('export-backup-btn');
  const importBtn = document.getElementById('import-backup-btn');
  const importInput = document.getElementById('import-backup-input');
  if (!exportBtn || !importBtn || !importInput) return;

  exportBtn.addEventListener('click', handleExportBackup);

  importBtn.addEventListener('click', () => {
    importInput.click();
  });

  importInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    // Reset value first so selecting the same file again works later
    e.target.value = '';
    await handleImportBackupFile(file);
  });
}

function computeMonthlyStats() {
  const year = state.currentMonth.getFullYear();
  const month = state.currentMonth.getMonth();
  const dim = daysInMonth(year, month);
  const recordMap = new Map();
  for (const r of state.monthRecords) recordMap.set(r.key, r.status);

  let done = 0;
  let missed = 0;
  let bestHabit = null;
  let bestRate = -1;
  let bestDone = 0;

  for (const habit of state.habits) {
    let hDone = 0;
    let hMissed = 0;
    for (let d = 1; d <= dim; d++) {
      const key = makeRecordKey(habit.id, dateStr(year, month, d));
      const s = recordMap.get(key);
      if (s === 'done') { done++; hDone++; }
      else if (s === 'missed') { missed++; hMissed++; }
    }
    const tracked = hDone + hMissed;
    const rate = tracked === 0 ? -1 : hDone / tracked;
    if (tracked > 0 && (rate > bestRate || (rate === bestRate && hDone > bestDone))) {
      bestRate = rate;
      bestHabit = habit;
      bestDone = hDone;
    }
  }

  const tracked = done + missed;
  const completionRate = tracked === 0 ? 0 : Math.round((done / tracked) * 100);
  return {
    done,
    missed,
    tracked,
    completionRate,
    bestHabitLabel: bestHabit ? truncate(bestHabit.name, 14) : '—',
    bestHabitDetail: bestHabit ? `${bestDone} completions` : 'no data yet',
  };
}

function truncate(str, n) {
  return str.length > n ? str.slice(0, n - 1) + '…' : str;
}

function computeWeeklyData() {
  // Current week (Mon-Sun) containing today
  const today = new Date();
  const start = startOfWeekMonday(today);
  const labels = [];
  const counts = [];
  const recordMap = new Map();
  for (const r of state.allRecords) {
    // count done per date
    if (r.status === 'done') {
      recordMap.set(r.date, (recordMap.get(r.date) || 0) + 1);
    }
  }

  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const ds = `${y}-${m}-${day}`;
    labels.push(d.toLocaleDateString('en-US', { weekday: 'short' }));
    counts.push(recordMap.get(ds) || 0);
  }
  return { labels, counts };
}

function renderWeeklyChart() {
  const canvas = document.getElementById('weekly-chart');
  if (!canvas) return;
  const { labels, counts } = computeWeeklyData();

  // destroy previous chart
  if (state.weeklyChart) {
    state.weeklyChart.destroy();
    state.weeklyChart = null;
  }

  const maxVal = Math.max(1, ...counts);
  const suggestedMax = Math.max(4, maxVal + 1);

  state.weeklyChart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Completed',
          data: counts,
          backgroundColor: '#FFD700',
          borderColor: '#FFD700',
          borderWidth: 1,
          borderRadius: 3,
          barPercentage: 0.6,
          categoryPercentage: 0.7,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#111',
          borderColor: '#FFD700',
          borderWidth: 1,
          titleColor: '#FFD700',
          bodyColor: '#fff',
          displayColors: false,
          callbacks: {
            label: (ctx) => `${ctx.parsed.y} completion${ctx.parsed.y === 1 ? '' : 's'}`,
          },
        },
      },
      scales: {
        x: {
          ticks: { color: '#f5f5f5', font: { family: '"Patrick Hand", cursive', size: 14 } },
          grid: { color: 'rgba(255,255,255,0.08)' },
          border: { color: 'rgba(255,255,255,0.25)' },
        },
        y: {
          beginAtZero: true,
          suggestedMax,
          ticks: {
            stepSize: 1,
            color: '#f5f5f5',
            font: { family: '"Patrick Hand", cursive', size: 13 },
          },
          grid: { color: 'rgba(255,255,255,0.08)' },
          border: { color: 'rgba(255,255,255,0.25)' },
        },
      },
    },
  });
}

// ---------- To-Do ----------
function bindTodoEvents() {
  const form = document.getElementById('todo-form');
  const input = document.getElementById('todo-input');
  const list = document.getElementById('todo-list');
  const clearBtn = document.getElementById('clear-completed-btn');

  if (clearBtn) {
    clearBtn.addEventListener('click', async () => {
      const completed = state.todos.filter((t) => t.done);
      if (completed.length === 0) return;
      const count = completed.length;
      const noun = count === 1 ? 'completed task' : 'completed tasks';
      const ok = await openConfirmDialog({
        title: 'Clear completed tasks?',
        message: `Delete ${count} ${noun}?`,
        detail: 'Incomplete tasks will stay in your list. This action cannot be undone.',
        confirmText: `Delete ${count}`,
        cancelText: 'Cancel',
        destructive: true,
      });
      if (!ok) return;
      const completedIds = completed.map((t) => t.id);
      try {
        await deleteTodos(completedIds);
        const idSet = new Set(completedIds);
        state.todos = state.todos.filter((t) => !idSet.has(t.id));
        clearError();
        render();
        document.getElementById('todo-input')?.focus();
      } catch (err) {
        showError('Could not clear completed tasks.', err);
      }
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const todo = { id: uid(), text: text.slice(0, 120), done: false, createdAt: Date.now() };
    try {
      await saveTodo(todo);
      state.todos.push(todo);
      input.value = '';
      clearError();
      render();
    } catch (err) {
      showError('Could not add task.', err);
    }
  });

  list.addEventListener('click', async (e) => {
    const edit = e.target.closest('[data-action="edit-todo"]');
    if (edit) {
      const id = edit.getAttribute('data-id');
      const todo = state.todos.find((t) => t.id === id);
      if (!todo) return;
      const trimmed = await openPromptDialog({
        title: 'Edit task',
        label: 'Task',
        initialValue: todo.text,
        confirmText: 'Save',
        emptyError: 'Task cannot be empty.',
        maxLength: 120,
      });
      if (trimmed === null) return;
      const updated = { ...todo, text: trimmed };
      try {
        await saveTodo(updated);
        todo.text = updated.text;
        clearError();
        render();
        document.querySelector(`[data-action="edit-todo"][data-id="${id}"]`)?.focus();
      } catch (err) {
        showError('Could not update task.', err);
      }
      return;
    }

    const del = e.target.closest('[data-action="delete-todo"]');
    if (del) {
      const id = del.getAttribute('data-id');
      try {
        await deleteTodo(id);
        state.todos = state.todos.filter((t) => t.id !== id);
        clearError();
        render();
      } catch (err) {
        showError('Could not delete task.', err);
      }
      return;
    }
  });

  list.addEventListener('change', async (e) => {
    const cb = e.target.closest('[data-action="toggle-todo"]');
    if (!cb) return;
    const id = cb.getAttribute('data-id');
    const todo = state.todos.find((t) => t.id === id);
    if (!todo) return;
    const nextDone = cb.checked;
    const updated = { ...todo, done: nextDone };
    try {
      await saveTodo(updated);
      todo.done = nextDone;
      clearError();
      render();
    } catch (err) {
      cb.checked = todo.done;
      showError('Could not update task status.', err);
    }
  });
}

// ---------- Data loading ----------
async function loadMonthRecords() {
  const mk = monthKeyFromDate(state.currentMonth);
  state.monthRecords = await getRecordsForMonth(mk);
}

async function loadAll() {
  state.habits = await getAllHabits();
  state.allRecords = await getAllRecords();
  await loadMonthRecords();
}

async function loadTodos() {
  state.todos = await getAllTodos();
}

async function seedIfEmpty() {
  const alreadySeeded = await getMeta(SEEDED_META_KEY);
  if (alreadySeeded) return;

  if (state.habits.length > 0 || state.allRecords.length > 0 || state.todos.length > 0) {
    await setMeta(SEEDED_META_KEY, true);
    return;
  }

  // Seed a few example habits so the tracker isn't empty on first run
  const samples = ['Read 20 min', 'Exercise', 'Drink water', 'Journal'];
  const now = Date.now();
  const seeded = samples.map((name, i) => ({ id: uid(), name, createdAt: now + i }));
  for (const h of seeded) await saveHabit(h);
  state.habits = seeded;

  // Add a few sample records for the current month to demonstrate real stats
  const today = new Date();
  const y = today.getFullYear();
  const m = today.getMonth();
  const dim = daysInMonth(y, m);
  const mk = monthKeyFromDate(today);
  const sampleRecords = [];
  // deterministic-ish sample based on day numbers
  for (let d = 1; d <= Math.min(today.getDate(), dim); d++) {
    for (let hi = 0; hi < seeded.length; hi++) {
      const mod = (d + hi) % 4;
      if (mod === 0) continue; // leave untracked sometimes
      const status = mod === 1 || mod === 2 ? 'done' : 'missed';
      const ds = dateStr(y, m, d);
      sampleRecords.push({
        key: makeRecordKey(seeded[hi].id, ds),
        habitId: seeded[hi].id,
        date: ds,
        month: mk,
        status,
      });
    }
  }
  for (const r of sampleRecords) await setRecord(r);
  await setMeta(SEEDED_META_KEY, true);
  state.allRecords = sampleRecords;
  await loadMonthRecords();
}

async function boot() {
  try {
    await loadAll();
    await loadTodos();
    await seedIfEmpty();
    render();
  } catch (err) {
    console.error('Failed to boot BulletHabits', err);
    app.innerHTML = `
      <div style="color:#fff;padding:40px;font-family:monospace">
        <h1 style="color:#FFD700">BulletHabits</h1>
        <p>Something went wrong loading your data.</p>
        <pre style="white-space:pre-wrap;color:#FF3333">${escapeHtml(err && err.message ? err.message : String(err))}</pre>
        <p>Try refreshing the page. If the problem persists, your browser may not support IndexedDB.</p>
      </div>
    `;
  }
}

boot();

if ('serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisterError(err) {
      console.error('Service worker registration failed', err);
    },
  });
}
