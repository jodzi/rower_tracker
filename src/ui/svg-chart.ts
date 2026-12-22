const SVG_NS = 'http://www.w3.org/2000/svg';
let gradientIdCounter = 0;

export interface ChartPoint {
  label: string;
  value: number;
}

export interface ChartOptions {
  title: string;
  color: string;
  points: ChartPoint[];
  invertY?: boolean;
  formatY: (value: number) => string;
  height?: number;
  referenceValue?: number | null;
  referenceLabel?: string;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, val] of Object.entries(attrs)) {
    el.setAttribute(key, String(val));
  }
  return el;
}

function createCardShell(title: string): { card: HTMLElement; header: HTMLElement } {
  const card = document.createElement('div');
  card.className = 'chart-card';

  const header = document.createElement('div');
  header.className = 'chart-header';

  const heading = document.createElement('span');
  heading.className = 'chart-title';
  heading.textContent = title;

  header.append(heading);
  card.append(header);
  return { card, header };
}

function computeBounds(values: number[]): { min: number; max: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === max) {
    const pad = min === 0 ? 1 : Math.abs(min) * 0.1;
    return { min: min - pad, max: max + pad };
  }
  const span = max - min;
  return { min: min - span * 0.08, max: max + span * 0.08 };
}

function appendGridAndAxes(
  svg: SVGSVGElement,
  width: number,
  height: number,
  padLeft: number,
  padRight: number,
  padTop: number,
  padBottom: number,
  min: number,
  max: number,
  invertY: boolean,
  formatY: (v: number) => string,
  points: ChartPoint[],
): void {
  const plotHeight = height - padTop - padBottom;
  const plotWidth = width - padLeft - padRight;

  // 3 horizontal gridlines (top, mid, bottom)
  for (let i = 0; i <= 2; i += 1) {
    const ratio = i / 2;
    const y = padTop + ratio * plotHeight;
    const value = invertY ? min + ratio * (max - min) : max - ratio * (max - min);

    const attrs: Record<string, string | number> = {
      x1: padLeft,
      y1: y,
      x2: width - padRight,
      y2: y,
      stroke: i === 2 ? '#2b3446' : '#1b2230',
      'stroke-width': 1,
    };
    if (i < 2) {
      attrs['stroke-dasharray'] = '3 4';
    }
    svg.append(svgEl('line', attrs));

    const label = svgEl('text', {
      x: padLeft - 8,
      y: y + 4,
      fill: '#9aa4b2',
      'font-size': 11,
      'font-variant-numeric': 'tabular-nums',
      'text-anchor': 'end',
    });
    label.textContent = formatY(value);
    svg.append(label);
  }

  // X-axis start, middle, and end labels
  if (points.length === 0) {
    return;
  }

  const labelIndices =
    points.length === 1
      ? [0]
      : points.length === 2
        ? [0, 1]
        : [0, Math.floor((points.length - 1) / 2), points.length - 1];

  for (const idx of labelIndices) {
    const pt = points[idx];
    if (!pt) continue;
    const x =
      points.length === 1
        ? padLeft + plotWidth / 2
        : padLeft + (idx / (points.length - 1)) * plotWidth;
    const anchor = idx === 0 ? 'start' : idx === points.length - 1 ? 'end' : 'middle';

    const label = svgEl('text', {
      x,
      y: height - 6,
      fill: '#9aa4b2',
      'font-size': 11,
      'text-anchor': points.length === 1 ? 'middle' : anchor,
    });
    label.textContent = pt.label;
    svg.append(label);
  }
}

/** Builds a lightweight dependency-free inline SVG line chart card. */
export function createLineChart(options: ChartOptions): HTMLElement {
  const {
    title,
    color,
    points,
    invertY = false,
    formatY,
    height = 190,
    referenceValue = null,
    referenceLabel,
  } = options;
  const { card, header } = createCardShell(title);

  if (points.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'chart-empty';
    empty.textContent = 'No data available';
    card.append(empty);
    return card;
  }

  let peakIndex = 0;
  let peakValue = points[0]?.value ?? 0;
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt) continue;
    if (invertY ? pt.value < peakValue : pt.value > peakValue) {
      peakValue = pt.value;
      peakIndex = i;
    }
  }
  const badge = document.createElement('span');
  badge.className = 'chart-latest';
  badge.textContent = invertY ? `Best ${formatY(peakValue)}` : `Max ${formatY(peakValue)}`;
  header.append(badge);

  const width = 600;
  const padLeft = 52;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;

  const boundsValues = points.map((p) => p.value);
  if (referenceValue !== null && Number.isFinite(referenceValue)) {
    boundsValues.push(referenceValue);
  }
  const { min, max } = computeBounds(boundsValues);
  const span = max - min || 1;

  const mapY = (val: number): number => {
    const norm = (val - min) / span;
    return invertY ? padTop + norm * plotHeight : padTop + (1 - norm) * plotHeight;
  };

  const mapX = (index: number): number =>
    points.length === 1
      ? padLeft + plotWidth / 2
      : padLeft + (index / (points.length - 1)) * plotWidth;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'chart-svg',
    role: 'img',
    'aria-label': title,
  });

  // Soft vertical gradient fill created safely via createElementNS
  gradientIdCounter += 1;
  const gradId = `chart-grad-${gradientIdCounter}`;
  const defs = svgEl('defs');
  const grad = svgEl('linearGradient', { id: gradId, x1: 0, y1: 0, x2: 0, y2: 1 });
  grad.append(
    svgEl('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': 0.24 }),
    svgEl('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0.02 }),
  );
  defs.append(grad);
  svg.append(defs);

  appendGridAndAxes(
    svg,
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    min,
    max,
    invertY,
    formatY,
    points,
  );

  // Optional dashed horizontal reference line (e.g. session average)
  if (referenceValue !== null && Number.isFinite(referenceValue)) {
    const refY = mapY(referenceValue);
    svg.append(
      svgEl('line', {
        x1: padLeft,
        y1: refY.toFixed(1),
        x2: width - padRight,
        y2: refY.toFixed(1),
        stroke: color,
        'stroke-opacity': 0.5,
        'stroke-width': 1.25,
        'stroke-dasharray': '5 4',
      }),
    );
    if (referenceLabel) {
      const refText = svgEl('text', {
        x: width - padRight - 2,
        y: Math.max(padTop + 10, refY - 5).toFixed(1),
        fill: color,
        'fill-opacity': 0.85,
        'font-size': 10,
        'font-weight': 600,
        'text-anchor': 'end',
      });
      refText.textContent = referenceLabel;
      svg.append(refText);
    }
  }

  const coords: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt) continue;
    coords.push({ x: mapX(i), y: mapY(pt.value) });
  }

  if (coords.length > 1) {
    const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (first && last) {
      const bottomY = padTop + plotHeight;
      const areaPoints = `${first.x.toFixed(1)},${bottomY} ${linePoints} ${last.x.toFixed(1)},${bottomY}`;
      svg.append(
        svgEl('polygon', {
          points: areaPoints,
          fill: `url(#${gradId})`,
        }),
      );
    }

    svg.append(
      svgEl('polyline', {
        points: linePoints,
        fill: 'none',
        stroke: color,
        'stroke-width': 2.25,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      }),
    );
  }

  const dotStep = points.length > 40 ? Math.ceil(points.length / 28) : 1;
  for (let i = 0; i < coords.length; i += dotStep) {
    const c = coords[i];
    if (!c) continue;
    svg.append(
      svgEl('circle', {
        cx: c.x.toFixed(1),
        cy: c.y.toFixed(1),
        r: points.length === 1 ? 5 : 2.5,
        fill: color,
      }),
    );
  }

  // Highlight Best / Max point with crisp dark halo
  const peakCoord = coords[peakIndex];
  if (peakCoord && coords.length > 1) {
    svg.append(
      svgEl('circle', {
        cx: peakCoord.x.toFixed(1),
        cy: peakCoord.y.toFixed(1),
        r: 4.5,
        fill: color,
        stroke: '#07090d',
        'stroke-width': 2,
      }),
    );
  }

  card.append(svg);
  return card;
}

/** Builds a lightweight dependency-free inline SVG vertical bar chart card. */
export function createBarChart(options: ChartOptions): HTMLElement {
  const { title, color, points, formatY, height = 190 } = options;
  const { card, header } = createCardShell(title);

  if (points.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'chart-empty';
    empty.textContent = 'No data available';
    card.append(empty);
    return card;
  }

  let maxVal = 0;
  for (const pt of points) {
    if (pt.value > maxVal) maxVal = pt.value;
  }
  const badge = document.createElement('span');
  badge.className = 'chart-latest';
  badge.textContent = `Max ${formatY(maxVal)}`;
  header.append(badge);

  const width = 600;
  const padLeft = 52;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotWidth = width - padLeft - padRight;
  const plotHeight = height - padTop - padBottom;

  const max = maxVal > 0 ? maxVal * 1.1 : 100;

  const svg = svgEl('svg', {
    viewBox: `0 0 ${width} ${height}`,
    class: 'chart-svg',
    role: 'img',
    'aria-label': title,
  });

  appendGridAndAxes(
    svg,
    width,
    height,
    padLeft,
    padRight,
    padTop,
    padBottom,
    0,
    max,
    false,
    formatY,
    points,
  );

  const slotWidth = plotWidth / points.length;
  const barWidth = Math.min(36, Math.max(4, slotWidth * 0.65));

  for (let i = 0; i < points.length; i += 1) {
    const pt = points[i];
    if (!pt) continue;
    const barHeight = Math.max(2, (pt.value / max) * plotHeight);
    const x = padLeft + i * slotWidth + (slotWidth - barWidth) / 2;
    const y = padTop + plotHeight - barHeight;

    svg.append(
      svgEl('rect', {
        x: x.toFixed(1),
        y: y.toFixed(1),
        width: barWidth.toFixed(1),
        height: barHeight.toFixed(1),
        rx: 3,
        fill: color,
        'fill-opacity': 0.85,
      }),
    );
  }

  card.append(svg);
  return card;
}
