import { BleClient, type ConnectionStatus, type TelemetrySource } from './ble/ble-client';
import { RowerDataMerger, type RowerData } from './ble/ftms-parser';
import { MockRower } from './ble/mock-rower';
import { SessionRecorder } from './session/recorder';
import {
  buildSessionCsvFilename,
  downloadCsv,
  serializeSessionCsv,
  serializeSessionsSummaryCsv,
} from './storage/csv';
import { SessionRepository } from './storage/db';
import { HistoryView } from './ui/history-view';
import { HudView } from './ui/hud-view';
import { SummaryModal } from './ui/summary-modal';
import { TrendsView } from './ui/trends-view';

type AppTab = 'live' | 'history' | 'trends';

class WakeLockController {
  private sentinel: WakeLockSentinel | null = null;
  private shouldHold = false;

  constructor() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.shouldHold) {
        void this.acquire();
      }
    });
  }

  setDesired(hold: boolean): void {
    this.shouldHold = hold;
    if (hold) {
      void this.acquire();
    } else {
      void this.release();
    }
  }

  private async acquire(): Promise<void> {
    if (!this.shouldHold || this.sentinel !== null || !('wakeLock' in navigator)) {
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      this.sentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) {
          this.sentinel = null;
        }
      });
    } catch {
      // Wake Lock can fail on low-battery mode or unsupported platforms; non-fatal.
    }
  }

  private async release(): Promise<void> {
    const current = this.sentinel;
    this.sentinel = null;
    if (current) {
      try {
        await current.release();
      } catch {
        // Ignore release errors if already released.
      }
    }
  }
}

function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    return;
  }

  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register('./sw.js')
      .then((registration) => registration.update())
      .catch(() => {
        // Service worker registration failure should not block app startup.
      });
  });
}

function mountApp(root: HTMLElement): void {
  const recorder = new SessionRecorder({ autoStart: true, inactivityTimeoutMs: 5_000 });
  const dataMerger = new RowerDataMerger();
  const sessionRepo = new SessionRepository();
  const wakeLock = new WakeLockController();

  const shell = document.createElement('div');
  shell.className = 'app-shell';

  // Top navigation + status bar
  const topBar = document.createElement('header');
  topBar.className = 'top-bar';

  const navTabs = document.createElement('nav');
  navTabs.className = 'nav-tabs';
  navTabs.setAttribute('role', 'tablist');
  navTabs.setAttribute('aria-label', 'Primary views');

  const statusGroup = document.createElement('div');
  statusGroup.className = 'status-group';

  const connPill = document.createElement('span');
  connPill.className = 'status-pill';
  connPill.setAttribute('role', 'status');
  connPill.setAttribute('aria-live', 'polite');
  connPill.textContent = 'Offline';

  const recPill = document.createElement('span');
  recPill.className = 'status-pill';
  recPill.setAttribute('role', 'status');
  recPill.setAttribute('aria-live', 'polite');
  recPill.textContent = 'Idle';

  const debugBtn = document.createElement('button');
  debugBtn.type = 'button';
  debugBtn.className = 'btn btn-ghost btn-sm';
  debugBtn.setAttribute('aria-pressed', 'false');
  debugBtn.textContent = 'BLE Debug';

  statusGroup.append(connPill, recPill, debugBtn);

  if (document.fullscreenEnabled) {
    const fullscreenBtn = document.createElement('button');
    fullscreenBtn.type = 'button';
    fullscreenBtn.className = 'btn btn-ghost btn-sm';
    fullscreenBtn.textContent = 'Fullscreen';

    const syncFullscreenBtn = (): void => {
      const isFull = document.fullscreenElement !== null;
      fullscreenBtn.textContent = isFull ? 'Exit Full' : 'Fullscreen';
      fullscreenBtn.classList.toggle('is-active', isFull);
      fullscreenBtn.setAttribute('aria-pressed', String(isFull));
    };

    fullscreenBtn.addEventListener('click', () => {
      if (document.fullscreenElement !== null) {
        void document.exitFullscreen().catch(() => {
          // Ignore exitFullscreen errors if browser already exited.
        });
      } else {
        void document.documentElement.requestFullscreen().catch(() => {
          // Ignore requestFullscreen errors on unsupported devices.
        });
      }
    });

    document.addEventListener('fullscreenchange', syncFullscreenBtn);
    syncFullscreenBtn();
    statusGroup.append(fullscreenBtn);
  }

  topBar.append(navTabs, statusGroup);

  const viewContainer = document.createElement('main');
  viewContainer.className = 'view-container';

  let activeSource: TelemetrySource | null = null;
  let currentTab: AppTab = 'live';

  const syncHeaderPills = (connStatus: ConnectionStatus): void => {
    const recState = recorder.getSnapshot().state;
    connPill.className = `status-pill is-${connStatus}`;
    connPill.textContent =
      connStatus === 'connected'
        ? 'BLE Live'
        : connStatus === 'connecting'
          ? 'Connecting'
          : connStatus === 'reconnecting'
            ? 'Reconnecting'
            : 'Disconnected';

    recPill.className = `status-pill is-${recState}`;
    recPill.textContent = recState;

    wakeLock.setDesired(connStatus === 'connected' || recState === 'recording');
  };

  const telemetryCallbacks = {
    onStatusChange: (status: ConnectionStatus, deviceName?: string, errorMessage?: string): void => {
      if (status === 'connected') {
        recorder.onConnect();
      } else if (status === 'disconnected' || status === 'reconnecting') {
        recorder.onDisconnect(Date.now());
      }
      if (status === 'disconnected' || status === 'connecting') {
        dataMerger.reset();
      }
      hudView.updateConnection(status, deviceName, errorMessage);
      hudView.updateRecorder(recorder.getSnapshot());
      syncHeaderPills(status);
    },
    onReading: (rawReading: RowerData): void => {
      const nowMs = Date.now();
      const merged = dataMerger.merge(rawReading, nowMs);
      // Invariant: Live HUD always updates immediately, independent of recorder state.
      hudView.updateLiveMetrics(merged, rawReading);
      recorder.onTelemetry(merged, nowMs);
      hudView.updateRecorder(recorder.getSnapshot());
      syncHeaderPills(activeSource?.getStatus() ?? 'disconnected');
    },
    onParseError: (error: string, rawHex: string): void => {
      hudView.recordParseError(error, rawHex);
    },
  };

  const bleClient = new BleClient(telemetryCallbacks);
  const mockRower = new MockRower(telemetryCallbacks, { intervalMs: 1_000, includeNativePower: true });

  const historyView = new HistoryView({
    onExportSessionCsv: (session) => {
      downloadCsv(buildSessionCsvFilename(session), serializeSessionCsv(session));
    },
    onExportAllCsv: () => {
      void sessionRepo.listSessions().then((sessions) => {
        if (sessions.length === 0) return;
        downloadCsv('rower-tracker-summary.csv', serializeSessionsSummaryCsv(sessions));
      });
    },
    onDeleteSession: async (sessionId) => {
      await sessionRepo.deleteSession(sessionId);
      await refreshHistoryAndTrends();
    },
    onSaveNote: async (sessionId, note) => {
      await sessionRepo.updateSessionNote(sessionId, note);
      await refreshHistoryAndTrends();
    },
  });

  const trendsView = new TrendsView();

  const refreshHistoryAndTrends = async (): Promise<void> => {
    try {
      const sessions = await sessionRepo.listSessions();
      historyView.setSessions(sessions);
      trendsView.setSessions(sessions);
    } catch {
      // Ignore transient IndexedDB read errors on startup.
    }
  };

  const summaryModal = new SummaryModal({
    onSaveNote: async (sessionId, note) => {
      await sessionRepo.updateSessionNote(sessionId, note);
      await refreshHistoryAndTrends();
    },
    onExportCsv: (session) => {
      downloadCsv(buildSessionCsvFilename(session), serializeSessionCsv(session));
    },
    onClose: () => {
      summaryModal.close();
      const isConnected = activeSource?.getStatus() === 'connected';
      recorder.reset(isConnected);
      hudView.updateRecorder(recorder.getSnapshot());
      syncHeaderPills(activeSource?.getStatus() ?? 'disconnected');
    },
  });

  const hudView = new HudView({
    onConnect: (acceptAllDevices) => {
      activeSource = bleClient;
      void bleClient.connect({ acceptAllDevices }).catch(() => {
        // Error banner is handled via onStatusChange callback.
      });
    },
    onSimulate: () => {
      if (activeSource && activeSource !== mockRower) {
        void activeSource.disconnect();
      }
      activeSource = mockRower;
      void mockRower.connect();
    },
    onReconnect: () => {
      if (activeSource) {
        void activeSource.reconnect().catch(() => {
          // Error banner is handled via onStatusChange callback.
        });
      }
    },
    onDisconnect: () => {
      if (activeSource) {
        void activeSource.disconnect();
      }
      hudView.clearLiveMetrics();
    },
    onPause: () => {
      recorder.pauseManual(Date.now());
      hudView.updateRecorder(recorder.getSnapshot());
      syncHeaderPills(activeSource?.getStatus() ?? 'disconnected');
    },
    onResume: () => {
      recorder.resume(Date.now());
      hudView.updateRecorder(recorder.getSnapshot());
      syncHeaderPills(activeSource?.getStatus() ?? 'disconnected');
    },
    onFinish: () => {
      const session = recorder.finish(Date.now());
      hudView.updateRecorder(recorder.getSnapshot(), session);
      syncHeaderPills(activeSource?.getStatus() ?? 'disconnected');
      summaryModal.open(session);
      void sessionRepo
        .saveSession(session)
        .then(async () => {
          summaryModal.setSaveStatus('Saved locally');
          await refreshHistoryAndTrends();
        })
        .catch(() => {
          summaryModal.setSaveStatus('Failed to save locally (export CSV to keep)', true);
        });
    },
    onDiscard: () => {
      const isConnected = activeSource?.getStatus() === 'connected';
      recorder.reset(isConnected);
      hudView.updateRecorder(recorder.getSnapshot());
      syncHeaderPills(activeSource?.getStatus() ?? 'disconnected');
    },
    onResetFinished: () => {
      const isConnected = activeSource?.getStatus() === 'connected';
      recorder.reset(isConnected);
      hudView.updateRecorder(recorder.getSnapshot());
      syncHeaderPills(activeSource?.getStatus() ?? 'disconnected');
    },
  });

  debugBtn.addEventListener('click', () => {
    const isOpen = hudView.toggleDebug();
    debugBtn.classList.toggle('is-active', isOpen);
    debugBtn.setAttribute('aria-pressed', String(isOpen));
  });

  const tabDefs: Array<{ id: AppTab; label: string }> = [
    { id: 'live', label: 'Live HUD' },
    { id: 'history', label: 'History' },
    { id: 'trends', label: 'Trends' },
  ];

  const tabButtons = new Map<AppTab, HTMLButtonElement>();
  const selectTab = (tab: AppTab): void => {
    currentTab = tab;
    for (const [id, btn] of tabButtons.entries()) {
      const isActive = id === currentTab;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    }
    if (tab === 'live') {
      viewContainer.replaceChildren(hudView.getElement());
    } else if (tab === 'history') {
      viewContainer.replaceChildren(historyView.getElement());
      void refreshHistoryAndTrends();
    } else {
      viewContainer.replaceChildren(trendsView.getElement());
      void refreshHistoryAndTrends();
    }
  };

  for (const def of tabDefs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-tab';
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', 'false');
    btn.textContent = def.label;
    btn.addEventListener('click', () => selectTab(def.id));
    tabButtons.set(def.id, btn);
    navTabs.append(btn);
  }

  // Keep recorder clock & auto-pause responsive even when BLE notifications pause.
  window.setInterval(() => {
    const prevState = recorder.getSnapshot().state;
    recorder.tick(Date.now());
    const nextSnapshot = recorder.getSnapshot();
    if (nextSnapshot.state === 'recording' || nextSnapshot.state !== prevState) {
      hudView.updateRecorder(nextSnapshot);
      syncHeaderPills(activeSource?.getStatus() ?? 'disconnected');
    }
  }, 1_000);

  selectTab('live');
  syncHeaderPills('disconnected');
  void refreshHistoryAndTrends();

  shell.append(topBar, viewContainer, summaryModal.getElement());
  root.replaceChildren(shell);
}

const appRoot = document.getElementById('app');
if (appRoot) {
  mountApp(appRoot);
}

registerServiceWorker();
