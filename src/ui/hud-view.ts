import { isWebBluetoothSupported, type ConnectionStatus } from '../ble/ble-client';
import { decodeFlags, type RowerData } from '../ble/ftms-parser';
import {
  formatDistance,
  formatDuration,
  formatSplit,
  formatSpm,
  resolvePower,
} from '../session/metrics';
import type { RecorderSnapshot, WorkoutSession } from '../session/recorder';

export interface HudHandlers {
  onConnect: (acceptAllDevices: boolean) => void;
  onSimulate: () => void;
  onReconnect: () => void;
  onDisconnect: () => void;
  onPause: () => void;
  onResume: () => void;
  onFinish: () => void;
  onDiscard: () => void;
  onResetFinished: () => void;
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

function createButton(
  label: string,
  variant: 'primary' | 'secondary' | 'danger' | 'ghost',
  onClick: () => void,
): HTMLButtonElement {
  const btn = createEl('button', `btn btn-${variant}`, label);
  btn.type = 'button';
  btn.addEventListener('click', onClick);
  return btn;
}

export class HudView {
  private readonly root: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly bannerTextEl: HTMLElement;
  private readonly bannerActionEl: HTMLElement;

  private readonly spmValueEl: HTMLElement;
  private readonly splitValueEl: HTMLElement;
  private readonly wattsValueEl: HTMLElement;
  private readonly wattsNoteEl: HTMLElement;

  private readonly timeValueEl: HTMLElement;
  private readonly distanceValueEl: HTMLElement;
  private readonly actionsContainerEl: HTMLElement;
  private readonly hintEl: HTMLElement;

  private readonly debugPanelEl: HTMLElement;
  private readonly debugSummaryEl: HTMLElement;
  private readonly debugHexEl: HTMLElement;
  private readonly debugFlagsEl: HTMLElement;
  private readonly debugFieldsEl: HTMLElement;
  private readonly debugPacketsEl: HTMLElement;
  private readonly debugErrorEl: HTMLElement;

  private connectionStatus: ConnectionStatus = 'disconnected';
  private deviceName: string | null = null;
  private connectionError: string | null = null;
  private recorderSnapshot: RecorderSnapshot = {
    state: 'disconnected',
    activeDurationSec: 0,
    totalDistanceMeters: 0,
    totalStrokes: 0,
    sampleCount: 0,
  };
  private finishedSession: WorkoutSession | null = null;
  private confirmDiscard = false;
  private debugOpen = false;
  private packetCount = 0;
  private recentPackets: string[] = [];

  constructor(private readonly handlers: HudHandlers) {
    this.root = createEl('section', 'hud-view');

    // Banner
    this.bannerEl = createEl('div', 'hud-banner hidden');
    this.bannerEl.setAttribute('role', 'status');
    this.bannerEl.setAttribute('aria-live', 'polite');
    this.bannerTextEl = createEl('span', 'hud-banner-text');
    this.bannerActionEl = createEl('div', 'hud-banner-actions');
    this.bannerEl.append(this.bannerTextEl, this.bannerActionEl);

    // Primary hero metrics
    const heroGrid = createEl('div', 'hud-hero-grid');

    const spmCard = createEl('div', 'metric-card metric-card-primary metric-card-spm');
    const spmLabel = createEl('span', 'metric-label', 'STROKE RATE');
    this.spmValueEl = createEl('div', 'metric-value metric-value-xl', '--');
    const spmUnit = createEl('span', 'metric-unit', 'SPM');
    spmCard.append(spmLabel, this.spmValueEl, spmUnit);

    const splitCard = createEl('div', 'metric-card metric-card-primary metric-card-split');
    const splitLabel = createEl('span', 'metric-label', '500M SPLIT');
    this.splitValueEl = createEl('div', 'metric-value metric-value-xl', '--:--');
    const splitUnit = createEl('span', 'metric-unit', '/500m');
    splitCard.append(splitLabel, this.splitValueEl, splitUnit);

    const wattsCard = createEl('div', 'metric-card metric-card-primary metric-card-watts');
    const wattsLabel = createEl('span', 'metric-label', 'POWER');
    this.wattsValueEl = createEl('div', 'metric-value metric-value-lg', '--');
    this.wattsNoteEl = createEl('span', 'metric-unit', 'WATTS');
    wattsCard.append(wattsLabel, this.wattsValueEl, this.wattsNoteEl);

    heroGrid.append(spmCard, splitCard, wattsCard);

    // Secondary row (Time, Distance, Controls)
    const secondaryGrid = createEl('div', 'hud-secondary-grid');

    const timeCard = createEl('div', 'metric-card metric-card-secondary metric-card-time');
    const timeLabel = createEl('span', 'metric-label', 'ELAPSED TIME');
    this.timeValueEl = createEl('div', 'metric-value metric-value-md', '00:00');
    timeCard.append(timeLabel, this.timeValueEl);

    const distCard = createEl('div', 'metric-card metric-card-secondary metric-card-distance');
    const distLabel = createEl('span', 'metric-label', 'DISTANCE');
    const distRow = createEl('div', 'metric-inline');
    this.distanceValueEl = createEl('span', 'metric-value metric-value-md', '0');
    const distUnit = createEl('span', 'metric-unit-inline', 'm');
    distRow.append(this.distanceValueEl, distUnit);
    distCard.append(distLabel, distRow);

    const controlsCard = createEl('div', 'controls-card');
    this.hintEl = createEl('div', 'controls-hint');
    this.actionsContainerEl = createEl('div', 'controls-actions');
    controlsCard.append(this.hintEl, this.actionsContainerEl);

    secondaryGrid.append(timeCard, distCard, controlsCard);

    // Collapsible BLE Debug Inspector
    this.debugPanelEl = createEl('aside', 'debug-panel hidden');
    const debugHeader = createEl('div', 'debug-header');
    const debugTitle = createEl('strong', undefined, 'BLE Debug Inspector (FTMS 0x2AD1)');
    this.debugSummaryEl = createEl('span', 'debug-summary', 'Packets: 0');
    debugHeader.append(debugTitle, this.debugSummaryEl);

    this.debugHexEl = createEl('div', 'debug-line', 'Latest Raw Hex: --');
    this.debugFlagsEl = createEl('div', 'debug-line', 'Latest Flags: --');
    this.debugFieldsEl = createEl('div', 'debug-line', 'Merged Fields: --');
    this.debugPacketsEl = createEl('div', 'debug-packets');
    this.debugErrorEl = createEl('div', 'debug-error hidden');
    this.debugPanelEl.append(
      debugHeader,
      this.debugHexEl,
      this.debugFlagsEl,
      this.debugFieldsEl,
      this.debugPacketsEl,
      this.debugErrorEl,
    );

    this.root.append(this.bannerEl, heroGrid, secondaryGrid, this.debugPanelEl);
    this.renderState();
  }

  getElement(): HTMLElement {
    return this.root;
  }

  toggleDebug(): boolean {
    this.debugOpen = !this.debugOpen;
    this.debugPanelEl.classList.toggle('hidden', !this.debugOpen);
    return this.debugOpen;
  }

  /**
   * Immediately updates live HUD tiles from merged FTMS telemetry and logs the
   * latest raw packets in the BLE Debug Inspector, independently of recording state.
   */
  updateLiveMetrics(merged: RowerData, rawReading?: RowerData): void {
    this.packetCount += 1;
    const raw = rawReading ?? merged;

    this.spmValueEl.textContent = formatSpm(merged.strokeRateSpm);
    this.splitValueEl.textContent = formatSplit(merged.instantaneousPaceSec);

    const power = resolvePower(merged.instantaneousPowerWatts, merged.instantaneousPaceSec);
    if (power.watts === null) {
      this.wattsValueEl.textContent = '--';
      this.wattsNoteEl.textContent = 'WATTS';
    } else if (power.source === 'derived') {
      this.wattsValueEl.textContent = String(power.watts);
      this.wattsNoteEl.textContent = 'WATTS (est)';
    } else {
      this.wattsValueEl.textContent = String(power.watts);
      this.wattsNoteEl.textContent = 'WATTS';
    }

    const flagsHex = `0x${raw.flags.toString(16).toUpperCase().padStart(4, '0')}`;
    this.recentPackets.unshift(`${flagsHex}: ${raw.rawHex || '--'}`);
    if (this.recentPackets.length > 4) {
      this.recentPackets.length = 4;
    }

    this.debugSummaryEl.textContent = `Packets: ${this.packetCount} | Latest Flags: ${flagsHex}`;
    this.debugHexEl.textContent = `Latest Raw Hex: ${raw.rawHex || '--'}`;
    this.debugFlagsEl.textContent = `Latest Flags: ${decodeFlags(raw.flags).join(', ')}`;
    this.debugFieldsEl.textContent = [
      `Merged: SPM=${merged.strokeRateSpm ?? '--'}`,
      `Strokes=${merged.strokeCount ?? '--'}`,
      `RawDist=${merged.totalDistanceMeters ?? '--'}m`,
      `Pace=${merged.instantaneousPaceSec ?? '--'}s`,
      `NativeW=${merged.instantaneousPowerWatts ?? '--'}`,
      `Elapsed=${merged.elapsedTimeSec ?? '--'}s`,
    ].join(' | ');

    const packetLines = this.recentPackets.map((entry, index) =>
      createEl('div', 'debug-packet-row', `#${this.packetCount - index} ${entry}`),
    );
    this.debugPacketsEl.replaceChildren(...packetLines);
    this.debugErrorEl.classList.add('hidden');
  }

  clearLiveMetrics(): void {
    this.spmValueEl.textContent = '--';
    this.splitValueEl.textContent = '--:--';
    this.wattsValueEl.textContent = '--';
    this.wattsNoteEl.textContent = 'WATTS';
    this.recentPackets = [];
    this.debugPacketsEl.replaceChildren();
  }

  recordParseError(error: string, rawHex: string): void {
    this.debugErrorEl.textContent = `Parse Error: ${error} [${rawHex}]`;
    this.debugErrorEl.classList.remove('hidden');
  }

  updateConnection(status: ConnectionStatus, deviceName?: string, errorMessage?: string): void {
    this.connectionStatus = status;
    this.deviceName = deviceName ?? null;
    this.connectionError = errorMessage ?? null;
    this.renderState();
  }

  updateRecorder(snapshot: RecorderSnapshot, finishedSession: WorkoutSession | null = null): void {
    this.recorderSnapshot = snapshot;
    if (finishedSession !== null) {
      this.finishedSession = finishedSession;
    } else if (snapshot.state !== 'finished') {
      this.finishedSession = null;
    }
    if (snapshot.state !== 'paused') {
      this.confirmDiscard = false;
    }
    this.renderState();
  }

  private renderState(): void {
    this.timeValueEl.textContent = formatDuration(this.recorderSnapshot.activeDurationSec);
    this.distanceValueEl.textContent = formatDistance(this.recorderSnapshot.totalDistanceMeters);

    this.renderBanner();
    this.renderControls();
  }

  private renderBanner(): void {
    this.bannerActionEl.replaceChildren();

    if (this.connectionStatus === 'reconnecting') {
      this.bannerEl.className = 'hud-banner hud-banner-warn';
      this.bannerTextEl.textContent = 'Bluetooth dropped — attempting automatic reconnect (session paused safely).';
      this.bannerActionEl.append(createButton('Reconnect Now', 'secondary', () => this.handlers.onReconnect()));
      return;
    }

    if (this.connectionError) {
      this.bannerEl.className = 'hud-banner hud-banner-error';
      this.bannerTextEl.textContent = this.connectionError;
      if (this.recorderSnapshot.state === 'paused') {
        this.bannerActionEl.append(createButton('Reconnect', 'secondary', () => this.handlers.onReconnect()));
      }
      return;
    }

    if (this.recorderSnapshot.state === 'finished' && this.finishedSession) {
      this.bannerEl.className = 'hud-banner hud-banner-success';
      this.bannerTextEl.textContent = `Workout finished — Total Distance: ${formatDistance(
        this.finishedSession.totalDistanceMeters,
      )} m (${formatDuration(this.finishedSession.activeDurationSec)})`;
      return;
    }

    if (!isWebBluetoothSupported() && this.connectionStatus === 'disconnected') {
      this.bannerEl.className = 'hud-banner hud-banner-info';
      this.bannerTextEl.textContent =
        'Web Bluetooth unavailable in this browser. Use Android Chrome over HTTPS or test with Simulate Rower.';
      return;
    }

    this.bannerEl.className = 'hud-banner hidden';
  }

  private renderControls(): void {
    this.actionsContainerEl.replaceChildren();
    const recState = this.recorderSnapshot.state;
    const isConnected = this.connectionStatus === 'connected';
    const isConnecting = this.connectionStatus === 'connecting';

    if (recState === 'finished') {
      this.hintEl.textContent = 'Session complete';
      this.actionsContainerEl.append(
        createButton('New Row', 'primary', () => this.handlers.onResetFinished()),
      );
      if (isConnected) {
        this.actionsContainerEl.append(
          createButton('Disconnect', 'ghost', () => this.handlers.onDisconnect()),
        );
      }
      return;
    }

    if (recState === 'recording') {
      this.hintEl.textContent = 'Recording (auto-pauses after 5s rest)';
      this.actionsContainerEl.append(
        createButton('Pause', 'secondary', () => this.handlers.onPause()),
        createButton('Finish & Save', 'primary', () => this.handlers.onFinish()),
      );
      return;
    }

    if (recState === 'paused') {
      this.hintEl.textContent = isConnected
        ? 'Paused — resume rowing or finish'
        : 'Paused (disconnected)';
      this.actionsContainerEl.append(
        createButton('Resume', 'secondary', () => this.handlers.onResume()),
        createButton('Finish & Save', 'primary', () => this.handlers.onFinish()),
      );
      if (this.confirmDiscard) {
        this.actionsContainerEl.append(
          createButton('Confirm Discard?', 'danger', () => {
            this.confirmDiscard = false;
            this.handlers.onDiscard();
          }),
        );
      } else {
        this.actionsContainerEl.append(
          createButton('Discard', 'ghost', () => {
            this.confirmDiscard = true;
            this.renderControls();
          }),
        );
      }
      return;
    }

    if (isConnected) {
      this.hintEl.textContent = `${this.deviceName ?? 'Rower'} connected — start rowing to auto-record`;
      this.actionsContainerEl.append(
        createButton('Disconnect', 'secondary', () => this.handlers.onDisconnect()),
      );
      return;
    }

    this.hintEl.textContent = isConnecting
      ? 'Connecting to rower...'
      : 'Connect Pooboo FTMS or test with simulator';

    const connectBtn = createButton('Connect Rower', 'primary', () => this.handlers.onConnect(false));
    connectBtn.disabled = isConnecting || !isWebBluetoothSupported();

    const allBtBtn = createButton('All BT Devices', 'secondary', () => this.handlers.onConnect(true));
    allBtBtn.disabled = isConnecting || !isWebBluetoothSupported();

    const simBtn = createButton('Simulate Rower', 'ghost', () => this.handlers.onSimulate());
    simBtn.disabled = isConnecting;

    this.actionsContainerEl.append(connectBtn, allBtBtn, simBtn);
  }
}
