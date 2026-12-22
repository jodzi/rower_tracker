import {
  formatDistance,
  formatDuration,
  formatSplit,
} from '../session/metrics';
import type { WorkoutSession } from '../session/recorder';

export interface SummaryModalHandlers {
  onSaveNote: (sessionId: string, note: string) => Promise<void>;
  onExportCsv: (session: WorkoutSession) => void;
  onClose: () => void;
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

function createStatItem(label: string, valueEl: HTMLElement): HTMLElement {
  const item = createEl('div', 'summary-stat');
  const labelEl = createEl('span', 'summary-stat-label', label);
  item.append(labelEl, valueEl);
  return item;
}

export class SummaryModal {
  private readonly backdrop: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly heroDistanceEl: HTMLElement;
  private readonly durationValueEl: HTMLElement;
  private readonly avgSplitValueEl: HTMLElement;
  private readonly avgWattsValueEl: HTMLElement;
  private readonly avgSpmValueEl: HTMLElement;
  private readonly strokesValueEl: HTMLElement;
  private readonly noteInput: HTMLInputElement;
  private readonly exportBtn: HTMLButtonElement;
  private readonly doneBtn: HTMLButtonElement;

  private activeSession: WorkoutSession | null = null;
  private lastSavedNote = '';
  private previouslyFocusedEl: HTMLElement | null = null;

  constructor(private readonly handlers: SummaryModalHandlers) {
    this.backdrop = createEl('div', 'modal-backdrop hidden');
    this.backdrop.setAttribute('role', 'dialog');
    this.backdrop.setAttribute('aria-modal', 'true');
    this.backdrop.setAttribute('aria-label', 'Workout Summary');

    const dialog = createEl('div', 'summary-modal');

    const header = createEl('div', 'summary-header');
    const title = createEl('h2', 'summary-title', 'Workout Complete');
    this.statusEl = createEl('span', 'summary-status', 'Saving locally…');
    header.append(title, this.statusEl);

    const hero = createEl('div', 'summary-hero');
    const heroLabel = createEl(
      'span',
      'summary-hero-label',
      'TOTAL DISTANCE (ENTER INTO GARMIN CONNECT)',
    );
    const heroRow = createEl('div', 'summary-hero-row');
    this.heroDistanceEl = createEl('span', 'summary-hero-value', '0');
    const heroUnit = createEl('span', 'summary-hero-unit', 'm');
    heroRow.append(this.heroDistanceEl, heroUnit);
    hero.append(heroLabel, heroRow);

    const statsGrid = createEl('div', 'summary-stats-grid');
    this.durationValueEl = createEl('span', 'summary-stat-value', '00:00');
    this.avgSplitValueEl = createEl('span', 'summary-stat-value', '--:--');
    this.avgWattsValueEl = createEl('span', 'summary-stat-value', '--');
    this.avgSpmValueEl = createEl('span', 'summary-stat-value', '--');
    this.strokesValueEl = createEl('span', 'summary-stat-value', '0');

    statsGrid.append(
      createStatItem('DURATION', this.durationValueEl),
      createStatItem('AVG /500M', this.avgSplitValueEl),
      createStatItem('AVG WATTS', this.avgWattsValueEl),
      createStatItem('AVG SPM', this.avgSpmValueEl),
      createStatItem('STROKES', this.strokesValueEl),
    );

    const noteGroup = createEl('label', 'summary-note-group');
    const noteLabel = createEl('span', 'summary-note-label', 'WORKOUT NOTE (OPTIONAL)');
    this.noteInput = createEl('input', 'summary-note-input');
    this.noteInput.type = 'text';
    this.noteInput.maxLength = 200;
    this.noteInput.placeholder = 'e.g. Peloton 20 min HIIT Row';
    noteGroup.append(noteLabel, this.noteInput);

    const actions = createEl('div', 'summary-actions');
    this.exportBtn = createEl('button', 'btn btn-secondary', 'Export CSV');
    this.exportBtn.type = 'button';
    this.exportBtn.addEventListener('click', () => {
      void this.handleExport();
    });

    this.doneBtn = createEl('button', 'btn btn-primary', 'Done');
    this.doneBtn.type = 'button';
    this.doneBtn.addEventListener('click', () => {
      void this.handleDone();
    });

    actions.append(this.exportBtn, this.doneBtn);
    dialog.append(header, hero, statsGrid, noteGroup, actions);
    this.backdrop.append(dialog);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.backdrop.classList.contains('hidden')) {
        void this.handleDone();
      }
    });
  }

  getElement(): HTMLElement {
    return this.backdrop;
  }

  open(session: WorkoutSession): void {
    this.activeSession = { ...session, samples: [...session.samples] };
    this.lastSavedNote = session.note;

    this.heroDistanceEl.textContent = formatDistance(session.totalDistanceMeters);
    this.durationValueEl.textContent = formatDuration(session.activeDurationSec);
    this.avgSplitValueEl.textContent = formatSplit(session.avgSplitSec);
    this.avgWattsValueEl.textContent = session.avgWatts !== null ? `${session.avgWatts} W` : '--';
    this.avgSpmValueEl.textContent = session.avgSpm !== null ? String(session.avgSpm) : '--';
    this.strokesValueEl.textContent = formatDistance(session.totalStrokes);
    this.noteInput.value = session.note;

    this.setSaveStatus('Saving locally…');
    this.previouslyFocusedEl =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.backdrop.classList.remove('hidden');
    this.doneBtn.focus();
  }

  close(): void {
    this.backdrop.classList.add('hidden');
    this.activeSession = null;
    this.previouslyFocusedEl?.focus();
    this.previouslyFocusedEl = null;
  }

  setSaveStatus(message: string, isError = false): void {
    this.statusEl.textContent = message;
    this.statusEl.classList.toggle('is-error', isError);
  }

  private async flushNoteIfEdited(): Promise<void> {
    if (!this.activeSession) {
      return;
    }
    const trimmed = this.noteInput.value.trim();
    if (trimmed === this.lastSavedNote) {
      return;
    }

    this.activeSession = { ...this.activeSession, note: trimmed };
    this.lastSavedNote = trimmed;
    await this.handlers.onSaveNote(this.activeSession.id, trimmed);
  }

  private async handleExport(): Promise<void> {
    if (!this.activeSession) {
      return;
    }
    try {
      await this.flushNoteIfEdited();
    } catch {
      // Export current in-memory note even if IndexedDB update fails.
    }
    this.handlers.onExportCsv(this.activeSession);
  }

  private async handleDone(): Promise<void> {
    try {
      await this.flushNoteIfEdited();
    } catch {
      // Non-fatal on close; workout summary was already saved on finish.
    }
    this.handlers.onClose();
  }
}
