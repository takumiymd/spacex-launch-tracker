// Launches-per-month bar chart. Single series, so no legend — the tile label
// names it. Direct labels only on the max and current months; a hover tooltip
// and a visually-hidden table carry the rest.

function barPath(x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h);
  const bottom = y + h;
  return [
    `M${x},${bottom}`,
    `L${x},${y + radius}`,
    `Q${x},${y} ${x + radius},${y}`,
    `L${x + w - radius},${y}`,
    `Q${x + w},${y} ${x + w},${y + radius}`,
    `L${x + w},${bottom}`,
    'Z',
  ].join(' ');
}

function niceMax(value) {
  if (value <= 5) return 5;
  const step = value <= 10 ? 2 : 5;
  return Math.ceil(value / step) * step;
}

export function renderMonthlyChart(container, months) {
  if (!months.length) {
    container.innerHTML = '<div class="chart-empty">INSUFFICIENT TELEMETRY</div>';
    return;
  }

  const width = Math.max(container.clientWidth || 420, 260);
  const height = 150;
  const pad = { top: 20, right: 6, bottom: 22, left: 26 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const maxCount = Math.max(...months.map((m) => m.count));
  const yMax = niceMax(maxCount);
  const ticks = [0, yMax / 2, yMax].filter((v, i, a) => a.indexOf(v) === i);
  const band = innerW / months.length;
  const barW = Math.min(24, band * 0.62);
  const yFor = (v) => pad.top + innerH * (1 - v / yMax);

  const gridHtml = ticks
    .map((v) => {
      const y = yFor(v);
      return `
        <line class="chart-grid" x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}"></line>
        <text class="chart-tick" x="${pad.left - 6}" y="${y + 3}" text-anchor="end">${v}</text>`;
    })
    .join('');

  const maxIdx = months.findIndex((m) => m.count === maxCount);
  const barsHtml = months
    .map((m, i) => {
      const x = pad.left + band * i + (band - barW) / 2;
      const barH = Math.max((m.count / yMax) * innerH, m.count > 0 ? 2 : 0);
      const y = yFor(0) - barH;
      const labelX = pad.left + band * i + band / 2;
      const showValue = i === maxIdx || m.current;
      return `
        ${m.count > 0 ? `<path class="chart-bar" d="${barPath(x, y, barW, barH, 4)}"></path>` : ''}
        ${showValue ? `<text class="chart-value" x="${labelX}" y="${y - 5}" text-anchor="middle">${m.count}</text>` : ''}
        <text class="chart-label${m.current ? ' is-current' : ''}" x="${labelX}" y="${height - 7}" text-anchor="middle">${m.label}</text>
        <rect class="chart-hit" data-idx="${i}" x="${pad.left + band * i}" y="${pad.top}" width="${band}" height="${innerH}" fill="transparent"></rect>`;
    })
    .join('');

  const tableRows = months
    .map((m) => `<tr><th scope="row">${m.label} ${m.year}</th><td>${m.count}</td></tr>`)
    .join('');

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"
         role="img" aria-label="SpaceX launches per month for the last ${months.length} months">
      ${gridHtml}
      ${barsHtml}
    </svg>
    <div class="chart-tip" role="status" hidden></div>
    <table class="sr-only">
      <caption>SpaceX launches per month</caption>
      <thead><tr><th scope="col">Month</th><th scope="col">Launches</th></tr></thead>
      <tbody>${tableRows}</tbody>
    </table>`;

  const tip = container.querySelector('.chart-tip');
  container.querySelectorAll('.chart-hit').forEach((hit) => {
    hit.addEventListener('mouseenter', () => {
      const m = months[Number(hit.dataset.idx)];
      tip.textContent = `${m.label} ${m.year} — ${m.count} ${m.count === 1 ? 'launch' : 'launches'}`;
      tip.hidden = false;
      const hitBox = hit.getBoundingClientRect();
      const box = container.getBoundingClientRect();
      tip.style.left = `${hitBox.left - box.left + hitBox.width / 2}px`;
      tip.style.top = `${hitBox.top - box.top - 4}px`;
    });
    hit.addEventListener('mouseleave', () => {
      tip.hidden = true;
    });
  });
}
