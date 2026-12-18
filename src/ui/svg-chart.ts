const SVG_NS = 'http://www.w3.org/2000/svg';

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

    svg.append(
      svgEl('line', {
        x1: padLeft,
        y1: y,
        x2: width - padRight,
        y2: y,
        stroke: '#1e2430',
        'stroke-width': 1,
      }),
    );

    const label = svgEl('text', {
      x: padLeft - 8,
      y: y + 4,
      fill: '#9aa4b2',
      'font-size': 11,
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
  const { title, color, points, invertY = false, formatY, height = 190 } = options;
  const { card, header } = createCardShell(title);

  if (points.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'chart-empty';
    empty.textContent = 'No data available';
    card.append(empty);
    return card;
  }

  let peakValue = points[0]?.value ?? 0;
  for (const pt of points) {
    if (invertY ? pt.value < peakValue : pt.value > peakValue) {
      peakValue = pt.value;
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

  const { min, max } = computeBounds(points.map((p) => p.value));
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
          fill: color,
          'fill-opacity': 0.14,
        }),
      );
    }

    svg.append(
      svgEl('polyline', {
        points: linePoints,
        fill: 'none',
        stroke: color,
        'stroke-width': 2.5,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      }),
    );
  }

  const dotStep = points.length > 40 ? Math.ceil(points.length / 30) : 1;
  for (let i = 0; i < coords.length; i += dotStep) {
    const c = coords[i];
    if (!c) continue;
    svg.append(
      svgEl('circle', {
        cx: c.x.toFixed(1),
        cy: c.y.toFixed(1),
        r: points.length === 1 ? 5 : 3,
        fill: color,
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
