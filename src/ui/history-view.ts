import { formatDistance, formatDuration, formatSplit } from '../session/metrics';
import type { WorkoutSession } from '../session/recorder';
import { createLineChart, type ChartPoint } from './svg-chart';

export interface HistoryViewHandlers {
  onExportSessionCsv: (session: WorkoutSession) => void;
  onExportAllCsv: () => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onSaveNote: (sessionId: string, note: string) => Promise<void>;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) {
    el.className = className;
  }
  if (text !== undefined) {
    el.textContent = text;
  }
  return el;
}

function formatSessionDate(timestampMs: number): string {
  return new Date(timestampMs).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export class HistoryView {
  private readonly root: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly exportAllBtn: HTMLButtonElement;
  private readonly bodyEl: HTMLElement;

  private sessions: WorkoutSession[] = [];
  private selectedId: string | null = null;
  private confirmDeleteId: string | null = null;

  constructor(private readonly handlers: HistoryViewHandlers) {
    this.root = createEl('section', 'history-view');

    const toolbar = createEl('div', 'section-toolbar');
    const titleGroup = createEl('div', 'section-title-group');
    const title = createEl('h2', 'section-title', 'Workout History');
    this.countEl = createEl('span', 'section-subtitle', '0 saved rows');
    titleGroup.append(title, this.countEl);

    this.exportAllBtn = createEl('button', 'btn btn-secondary btn-sm', 'Export All CSV');
    this.exportAllBtn.type = 'button';
    this.exportAllBtn.addEventListener('click', () => this.handlers.onExportAllCsv());

    toolbar.append(titleGroup, this.exportAllBtn);

    this.bodyEl = createEl('div', 'history-body');
    this.root.append(toolbar, this.bodyEl);
    this.render();
  }

  getElement(): HTMLElement {
    return this.root;
  }

  setSessions(sessions: WorkoutSession[]): void {
    this.sessions = sessions;
    if (this.sessions.length === 0) {
      this.selectedId = null;
    } else if (!this.sessions.some((s) => s.id === this.selectedId)) {
      this.selectedId = this.sessions[0]?.id ?? null;
    }
    this.confirmDeleteId = null;
    this.render();
  }

  private render(): void {
    const count = this.sessions.length;
    this.countEl.textContent = count === 1 ? '1 saved row' : `${count} saved rows`;
    this.exportAllBtn.disabled = count === 0;

    if (count === 0) {
      const empty = createEl('div', 'placeholder-panel');
      const h = createEl('h3', 'placeholder-title', 'No workouts saved yet');
      const p = createEl(
        'p',
        'placeholder-copy',
        'Finish a live or simulated row to save your first workout locally.',
      );
      empty.append(h, p);
      this.bodyEl.replaceChildren(empty);
      return;
    }

    const layout = createEl('div', 'history-layout');
    const listEl = createEl('div', 'history-list');

    for (const session of this.sessions) {
      const item = createEl(
        'button',
        session.id === this.selectedId ? 'history-item is-selected' : 'history-item',
      );
      item.type = 'button';
      item.addEventListener('click', () => {
        this.selectedId = session.id;
        this.confirmDeleteId = null;
        this.render();
      });

      const topRow = createEl('div', 'history-item-top');
      topRow.append(
        createEl('span', 'history-item-date', formatSessionDate(session.startedAt)),
        createEl('span', 'history-item-dist', `${formatDistance(session.totalDistanceMeters)} m`),
      );

      const metaRow = createEl(
        'div',
        'history-item-meta',
        `${formatDuration(session.activeDurationSec)} • ${formatSplit(session.avgSplitSec)} /500m • ${
          session.avgWatts !== null ? `${session.avgWatts} W` : '-- W'
        }`,
      );

      item.append(topRow, metaRow);
      if (session.note) {
        item.append(createEl('div', 'history-item-note', session.note));
      }
      listEl.append(item);
    }

    const selected = this.sessions.find((s) => s.id === this.selectedId) ?? this.sessions[0];
    const detailEl = createEl('div', 'history-detail');
    if (selected) {
      this.renderDetail(detailEl, selected);
    }

    layout.append(listEl, detailEl);
    this.bodyEl.replaceChildren(layout);
  }

  private renderDetail(container: HTMLElement, session: WorkoutSession): void {
    const header = createEl('div', 'detail-header');
    const headerInfo = createEl('div');
    headerInfo.append(createEl('h3', 'detail-title', formatSessionDate(session.startedAt)));

    const actions = createEl('div', 'detail-actions');
    const exportBtn = createEl('button', 'btn btn-secondary btn-sm', 'Export CSV');
    exportBtn.type = 'button';
    exportBtn.addEventListener('click', () => this.handlers.onExportSessionCsv(session));

    const isConfirming = this.confirmDeleteId === session.id;
    const deleteBtn = createEl(
      'button',
      isConfirming ? 'btn btn-danger btn-sm' : 'btn btn-ghost btn-sm',
      isConfirming ? 'Confirm Delete?' : 'Delete',
    );
    deleteBtn.type = 'button';
    deleteBtn.addEventListener('click', () => {
      if (this.confirmDeleteId !== session.id) {
        this.confirmDeleteId = session.id;
        this.render();
        return;
      }
      this.confirmDeleteId = null;
      void this.handlers.onDeleteSession(session.id);
    });

    actions.append(exportBtn, deleteBtn);
    header.append(headerInfo, actions);

    const noteForm = createEl('form', 'detail-note-row');
    const noteInput = createEl('input', 'detail-note-input');
    noteInput.type = 'text';
    noteInput.maxLength = 200;
    noteInput.placeholder = 'Add workout note…';
    noteInput.value = session.note;
    noteInput.setAttribute('aria-label', 'Workout note');

    const saveNoteBtn = createEl('button', 'btn btn-secondary btn-sm', 'Save Note');
    saveNoteBtn.type = 'submit';
    saveNoteBtn.disabled = true;

    noteInput.addEventListener('input', () => {
      saveNoteBtn.disabled = noteInput.value.trim() === session.note;
      saveNoteBtn.textContent = 'Save Note';
    });

    noteForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const trimmed = noteInput.value.trim();
      if (trimmed === session.note) {
        return;
      }
      saveNoteBtn.disabled = true;
      saveNoteBtn.textContent = 'Saving…';
      void this.handlers
        .onSaveNote(session.id, trimmed)
        .then(() => {
          session.note = trimmed;
          saveNoteBtn.textContent = 'Saved';
        })
        .catch(() => {
          saveNoteBtn.disabled = false;
          saveNoteBtn.textContent = 'Retry Save';
        });
    });

    noteForm.append(noteInput, saveNoteBtn);

    const stats = createEl('div', 'summary-stats-grid');
    const addStat = (label: string, val: string): void => {
      const box = createEl('div', 'summary-stat');
      box.append(
        createEl('span', 'summary-stat-label', label),
        createEl('span', 'summary-stat-value', val),
      );
      stats.append(box);
    };

    addStat('DISTANCE', `${formatDistance(session.totalDistanceMeters)} m`);
    addStat('DURATION', formatDuration(session.activeDurationSec));
    addStat('AVG /500M', formatSplit(session.avgSplitSec));
    addStat('AVG WATTS', session.avgWatts !== null ? `${session.avgWatts} W` : '--');
    addStat('AVG SPM', session.avgSpm !== null ? String(session.avgSpm) : '--');

    const splitPoints: ChartPoint[] = [];
    const wattPoints: ChartPoint[] = [];
    const spmPoints: ChartPoint[] = [];

    for (const sample of session.samples) {
      const label = formatDuration(sample.t);
      if (sample.splitSec !== null) {
        splitPoints.push({ label, value: sample.splitSec });
      }
      if (sample.watts !== null && sample.watts > 0) {
        wattPoints.push({ label, value: sample.watts });
      }
      if (sample.spm !== null && sample.spm > 0) {
        spmPoints.push({ label, value: sample.spm });
      }
    }

    const charts = createEl('div', 'charts-grid');
    charts.append(
      createLineChart({
        title: '500m Split (faster higher)',
        color: '#38bdf8',
        points: splitPoints,
        invertY: true,
        formatY: (v) => formatSplit(v),
        referenceValue: session.avgSplitSec,
        referenceLabel: session.avgSplitSec !== null ? `Avg ${formatSplit(session.avgSplitSec)}` : undefined,
      }),
      createLineChart({
        title: 'Power (Watts)',
        color: '#34d399',
        points: wattPoints,
        formatY: (v) => `${Math.round(v)} W`,
        referenceValue: session.avgWatts,
        referenceLabel: session.avgWatts !== null ? `Avg ${session.avgWatts} W` : undefined,
      }),
      createLineChart({
        title: 'Stroke Rate (SPM)',
        color: '#fbbf24',
        points: spmPoints,
        formatY: (v) => `${Math.round(v)}`,
        referenceValue: session.avgSpm,
        referenceLabel: session.avgSpm !== null ? `Avg ${session.avgSpm}` : undefined,
      }),
    );

    container.append(header, noteForm, stats, charts);
  }
}
