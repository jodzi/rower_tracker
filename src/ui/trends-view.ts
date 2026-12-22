import { formatDistance, formatDuration, formatSplit } from '../session/metrics';
import type { WorkoutSession } from '../session/recorder';
import { createBarChart, createLineChart, type ChartPoint } from './svg-chart';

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

function formatShortDate(timestampMs: number): string {
  return new Date(timestampMs).toLocaleDateString(undefined, {
    month: 'numeric',
    day: 'numeric',
  });
}

export class TrendsView {
  private readonly root: HTMLElement;
  private sessions: WorkoutSession[] = [];

  constructor() {
    this.root = createEl('section', 'trends-view');
    this.render();
  }

  getElement(): HTMLElement {
    return this.root;
  }

  setSessions(sessions: WorkoutSession[]): void {
    this.sessions = sessions;
    this.render();
  }

  private render(): void {
    if (this.sessions.length === 0) {
      const empty = createEl('div', 'placeholder-panel');
      empty.append(
        createEl('h3', 'placeholder-title', 'No trend data yet'),
        createEl(
          'p',
          'placeholder-copy',
          'Complete at least one workout to track your 500m Split, Watts, and Distance over time.',
        ),
      );
      this.root.replaceChildren(empty);
      return;
    }

    // Chronological order (oldest -> newest) for left-to-right trend charts.
    const chronological = [...this.sessions].sort((a, b) => a.startedAt - b.startedAt);

    let totalMeters = 0;
    let totalSec = 0;
    let bestSplitSec: number | null = null;

    const splitPoints: ChartPoint[] = [];
    const wattsPoints: ChartPoint[] = [];
    const distancePoints: ChartPoint[] = [];

    for (const session of chronological) {
      totalMeters += session.totalDistanceMeters;
      totalSec += session.activeDurationSec;

      if (
        session.avgSplitSec !== null &&
        (bestSplitSec === null || session.avgSplitSec < bestSplitSec)
      ) {
        bestSplitSec = session.avgSplitSec;
      }

      const label = formatShortDate(session.startedAt);
      if (session.avgSplitSec !== null) {
        splitPoints.push({ label, value: session.avgSplitSec });
      }
      if (session.avgWatts !== null && session.avgWatts > 0) {
        wattsPoints.push({ label, value: session.avgWatts });
      }
      distancePoints.push({ label, value: session.totalDistanceMeters });
    }

    const toolbar = createEl('div', 'section-toolbar');
    const titleGroup = createEl('div', 'section-title-group');
    titleGroup.append(
      createEl('h2', 'section-title', 'Workout Trends'),
      createEl('span', 'section-subtitle', `Across ${chronological.length} sessions`),
    );
    toolbar.append(titleGroup);

    const summaryGrid = createEl('div', 'trends-summary-grid');
    const addSummary = (label: string, val: string): void => {
      const box = createEl('div', 'summary-stat');
      box.append(
        createEl('span', 'summary-stat-label', label),
        createEl('span', 'summary-stat-value', val),
      );
      summaryGrid.append(box);
    };

    addSummary('WORKOUTS', String(chronological.length));
    addSummary('TOTAL DISTANCE', `${formatDistance(totalMeters)} m`);
    addSummary('TOTAL TIME', formatDuration(totalSec));
    addSummary('BEST AVG /500M', formatSplit(bestSplitSec));

    const chartsGrid = createEl('div', 'charts-grid');
    chartsGrid.append(
      createLineChart({
        title: 'Avg 500m Split Over Time (faster higher)',
        color: '#38bdf8',
        points: splitPoints,
        invertY: true,
        formatY: (v) => formatSplit(v),
      }),
      createLineChart({
        title: 'Avg Power Over Time (Watts)',
        color: '#34d399',
        points: wattsPoints,
        formatY: (v) => `${Math.round(v)} W`,
      }),
      createBarChart({
        title: 'Distance Per Session (m)',
        color: '#60a5fa',
        points: distancePoints,
        formatY: (v) => `${formatDistance(v)} m`,
      }),
    );

    this.root.replaceChildren(toolbar, summaryGrid, chartsGrid);
  }
}
