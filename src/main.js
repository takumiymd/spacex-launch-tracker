import './style.css';
import { loadLaunches, CACHE_TTL } from './api.js';
import { renderMonthlyChart } from './chart.js';

// ---------- helpers ----------

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);

const pad2 = (n) => String(n).padStart(2, '0');

function fmtLocal(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtUTC(iso) {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}.${pad2(d.getUTCMonth() + 1)}.${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
}

function fmtShort(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
}

function countdownStr(iso) {
  let diff = new Date(iso).getTime() - Date.now();
  const sign = diff < 0 ? '+' : '-';
  diff = Math.abs(diff);
  const d = Math.floor(diff / 86400000);
  const h = Math.floor(diff / 3600000) % 24;
  const m = Math.floor(diff / 60000) % 60;
  const s = Math.floor(diff / 1000) % 60;
  return `T${sign} ${pad2(d)}:${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

// LL2 names launches "Vehicle | Mission" — show just the mission part where
// the vehicle is already displayed alongside.
function missionName(launch) {
  const parts = String(launch.name ?? '').split('|');
  return (parts[1] ?? parts[0]).trim() || launch.name;
}

function vehicleName(launch) {
  return launch.rocket?.configuration?.full_name || launch.rocket?.configuration?.name || 'SpaceX Rocket';
}

function statusChip(launch) {
  const abbrev = launch.status?.abbrev;
  let cls = 'status-upcoming';
  let text = 'UPCOMING';
  if (abbrev === 'Success') {
    cls = 'status-success';
    text = 'SUCCESS';
  } else if (abbrev === 'Failure' || abbrev === 'Partial Failure') {
    cls = 'status-failed';
    text = abbrev.toUpperCase();
  } else if (abbrev === 'Go') {
    cls = 'status-success';
    text = 'GO FOR LAUNCH';
  } else if (abbrev === 'In Flight') {
    cls = 'status-success';
    text = 'IN FLIGHT';
  } else if (abbrev === 'TBC' || abbrev === 'TBD') {
    cls = 'status-tbd';
    text = abbrev;
  } else if (abbrev === 'Hold') {
    cls = 'status-tbd';
    text = 'HOLD';
  }
  return `<span class="launch-item-status ${cls}">${text}</span>`;
}

function youtubeId(launch) {
  const vids = launch.vidURLs || launch.vid_urls || [];
  for (const vid of vids) {
    const match = String(vid.url ?? '').match(/(?:youtube\.com\/(?:watch\?v=|live\/)|youtu\.be\/)([\w-]{6,})/);
    if (match) return match[1];
  }
  return null;
}

// ---------- state ----------

const FINISHED = new Set(['Success', 'Failure', 'Partial Failure']);

const state = {
  upcoming: [],
  past: [],
  tab: 'upcoming',
  query: '',
  selectedId: null,
  meta: { source: null, ts: null },
};

function allById() {
  const map = new Map();
  for (const l of [...state.upcoming, ...state.past]) map.set(l.id, l);
  return map;
}

function nextLaunch() {
  return [...state.upcoming]
    .filter((l) => !FINISHED.has(l.status?.abbrev))
    .sort((a, b) => new Date(a.net) - new Date(b.net))[0] ?? null;
}

function visibleLaunches() {
  const byNetAsc = (a, b) => new Date(a.net) - new Date(b.net);
  const byNetDesc = (a, b) => new Date(b.net) - new Date(a.net);
  let items;
  if (state.tab === 'upcoming') items = [...state.upcoming].sort(byNetAsc);
  else if (state.tab === 'past') items = [...state.past].sort(byNetDesc);
  else items = [...allById().values()].sort(byNetDesc);

  const q = state.query.trim().toLowerCase();
  if (q) {
    items = items.filter((l) =>
      [l.name, vehicleName(l), l.pad?.name, l.pad?.location?.name]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }
  return items;
}

// ---------- stats ----------

function computeStats(past) {
  const sorted = [...past].sort((a, b) => new Date(b.net) - new Date(a.net));
  const year = new Date().getFullYear();
  const ytd = sorted.filter((l) => new Date(l.net).getFullYear() === year).length;

  const finished = sorted.filter((l) => FINISHED.has(l.status?.abbrev));
  const successes = finished.filter((l) => l.status.abbrev === 'Success').length;
  const successRate = finished.length ? (successes / finished.length) * 100 : null;

  let streak = 0;
  for (const l of finished) {
    if (l.status.abbrev === 'Success') streak += 1;
    else break;
  }

  const window = sorted.slice(0, 20);
  const cadence =
    window.length > 1
      ? (new Date(window[0].net) - new Date(window[window.length - 1].net)) / 86400000 / (window.length - 1)
      : null;

  return { ytd, successRate, finishedCount: finished.length, streak, cadence, year };
}

// Counts per fully-covered calendar month, capped at the last 12.
function monthlyCounts(past) {
  if (!past.length) return [];
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const counts = new Map();
  let oldest = new Date(past[0].net);
  for (const l of past) {
    const d = new Date(l.net);
    if (d < oldest) oldest = d;
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  // The oldest fetched month is only partially covered by a fixed-size page —
  // include it only if the oldest launch fell on day 1.
  const start = new Date(oldest.getFullYear(), oldest.getMonth() + (oldest.getDate() === 1 ? 0 : 1), 1);
  const now = new Date();
  const months = [];
  const cursor = new Date(start);
  while (cursor <= now) {
    const key = `${cursor.getFullYear()}-${cursor.getMonth()}`;
    months.push({
      key,
      label: MONTHS[cursor.getMonth()],
      year: cursor.getFullYear(),
      count: counts.get(key) ?? 0,
      current: cursor.getFullYear() === now.getFullYear() && cursor.getMonth() === now.getMonth(),
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return months.slice(-12);
}

// ---------- shell ----------

document.querySelector('#app').innerHTML = `
  <div class="scanline-bar"></div>
  <div class="top-bar">
    <div class="top-bar-left">
      <div class="module" style="font-size: 14px;">[ SPACEX LAUNCH MONITOR ]</div>
      <div class="module amber">[ SYS: ORBITAL TELEMETRY ]</div>
      <a class="module amber" href="https://www.spacex.com/" target="_blank" rel="noopener">[ SPACEX.COM ↗ ]</a>
    </div>
    <div class="top-bar-center">
      <div class="module" id="clock">[ SYS.TIME: --:--:-- ]</div>
      <div class="module" id="next-module" style="display:none"></div>
    </div>
    <div class="top-bar-right">
      <div class="module amber" id="api-status">[ API: INIT ]</div>
      <button class="module-btn" id="sync-btn" title="Refresh launch data">[ SYNC ]</button>
    </div>
  </div>

  <div class="stats-bar" id="stats-bar" style="display:none"></div>

  <div class="dashboard">
    <div class="dash-left">
      <div class="panel list-panel" style="animation-delay: 0.1s">
        <div class="panel-header">
          <span>[ MISSION.LOG ]</span>
          <span class="sub" id="list-count"></span>
        </div>
        <div class="list-controls">
          <div class="tabs" role="tablist">
            <button class="tab is-active" data-tab="upcoming" role="tab" aria-selected="true">UPCOMING</button>
            <button class="tab" data-tab="past" role="tab" aria-selected="false">PAST</button>
            <button class="tab" data-tab="all" role="tab" aria-selected="false">ALL</button>
          </div>
          <input class="search" id="search" type="search" placeholder="> FILTER: MISSION / VEHICLE / PAD" aria-label="Filter missions" />
        </div>
        <div class="launch-list" id="launch-list"></div>
      </div>
      <div class="panel chart-panel" style="animation-delay: 0.15s">
        <div class="panel-header">
          <span>[ LAUNCH.RATE /MO ]</span>
        </div>
        <div class="chart-body" id="chart-body"></div>
      </div>
    </div>

    <div class="panel" style="animation-delay: 0.2s">
      <div class="panel-header">
        <span>[ MISSION.DETAILS ]</span>
        <span class="sub" id="detail-countdown"></span>
      </div>
      <div class="launch-details" id="launch-details">
        <div class="details-placeholder">SELECT MISSION LOG TO VIEW DETAILS</div>
      </div>
    </div>
  </div>

  <div class="loading-overlay" id="loading">
    <span>[ INITIALIZING SYSTEM... ]</span>
  </div>
`;

// ---------- top bar ----------

function tickClock() {
  const now = new Date();
  document.getElementById('clock').textContent =
    `[ SYS.TIME: ${now.getFullYear()}.${pad2(now.getMonth() + 1)}.${pad2(now.getDate())} ` +
    `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())} ]`;
}

function tickCountdowns() {
  const next = nextLaunch();
  const nextEl = document.getElementById('next-module');
  if (next) {
    const name = missionName(next);
    const short = name.length > 26 ? `${name.slice(0, 25)}…` : name;
    nextEl.style.display = '';
    nextEl.textContent = `[ ${countdownStr(next.net)} → ${short.toUpperCase()} ]`;
  } else {
    nextEl.style.display = 'none';
  }

  const detailEl = document.getElementById('detail-countdown');
  if (detailEl.dataset.net) {
    detailEl.textContent = `[ ${countdownStr(detailEl.dataset.net)} ]`;
  }
}

function renderApiStatus() {
  const el = document.getElementById('api-status');
  const { source, ts } = state.meta;
  const stamp = ts ? `${pad2(new Date(ts).getHours())}:${pad2(new Date(ts).getMinutes())}` : '';
  const map = {
    live: ['module', `[ API: OK · ${stamp} ]`],
    mirror: ['module amber', `[ API: MIRROR · ${stamp} ]`],
    cache: ['module amber', `[ API: CACHE · ${stamp} ]`],
    stale: ['module yellow', `[ API: STALE · ${stamp} ]`],
    error: ['module red blink', '[ API: ERROR ]'],
  };
  const [cls, text] = map[state.meta.source] ?? ['module amber', '[ API: INIT ]'];
  el.className = cls;
  el.textContent = text;
}

// ---------- stats bar ----------

function renderStats() {
  const stats = computeStats(state.past);
  const bar = document.getElementById('stats-bar');
  bar.style.display = '';
  bar.innerHTML = `
    <div class="stats-group">
      <div class="module amber">[ LAUNCHES.YTD: <span class="module">${stats.ytd}</span> ]</div>
      <div class="module amber">[ SUCCESS.RATE: <span class="module">${stats.successRate == null ? '—' : stats.successRate.toFixed(1)}%</span> · LAST ${stats.finishedCount} ]</div>
      <div class="module amber">[ STREAK: <span class="module">${stats.streak}${stats.streak === stats.finishedCount ? '+' : ''}</span> ]</div>
      <div class="module amber">[ CADENCE: <span class="module">${stats.cadence == null ? '—' : stats.cadence.toFixed(1)}D</span> AVG ]</div>
    </div>
    <div class="stats-group">
      <div class="module amber">[ DATA.SRC: SPACE DEVS ]</div>
    </div>
  `;
  renderMonthlyChart(document.getElementById('chart-body'), monthlyCounts(state.past));
}

// ---------- list ----------

function renderList() {
  const items = visibleLaunches();
  document.getElementById('list-count').textContent = `${items.length} REC`;

  const listEl = document.getElementById('launch-list');
  if (!items.length) {
    listEl.innerHTML = '<div class="list-empty">[ NO RECORDS MATCH QUERY ]</div>';
    return;
  }

  listEl.innerHTML = items
    .map(
      (l) => `
      <button class="launch-item${l.id === state.selectedId ? ' active' : ''}" data-id="${esc(l.id)}">
        <div class="launch-item-header">
          <span class="launch-item-title">${esc(missionName(l))}</span>
          ${statusChip(l)}
        </div>
        <div class="launch-item-date">T-0: ${esc(fmtShort(l.net))}</div>
        <div class="launch-item-meta">VEHICLE: ${esc(vehicleName(l).toUpperCase())} · ${esc((l.pad?.location?.name ?? '').split(',')[0].toUpperCase())}</div>
      </button>`
    )
    .join('');
}

// ---------- details ----------

function renderDetails() {
  const el = document.getElementById('launch-details');
  const countdownEl = document.getElementById('detail-countdown');
  const launch = allById().get(state.selectedId);

  if (!launch) {
    el.innerHTML = '<div class="details-placeholder">SELECT MISSION LOG TO VIEW DETAILS</div>';
    countdownEl.textContent = '';
    delete countdownEl.dataset.net;
    return;
  }

  const ytId = youtubeId(launch);
  let mediaHtml;
  if (ytId) {
    mediaHtml = `<div class="video-container"><iframe src="https://www.youtube-nocookie.com/embed/${ytId}" title="Launch webcast"
      allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen loading="lazy"></iframe></div>`;
  } else if (launch.image) {
    mediaHtml = `<div class="video-container"><img src="${esc(launch.image)}" alt="${esc(launch.name)}" loading="lazy" /></div>`;
  } else {
    mediaHtml = '<div class="video-container"><div>[ NO MEDIA FEED AVAILABLE ]</div></div>';
  }

  const abbrev = launch.status?.abbrev;
  let statusHtml;
  if (abbrev === 'Success') {
    statusHtml = `<span class="module" style="color: var(--cockpit-green)">${esc((launch.status?.name ?? '').toUpperCase())}</span>`;
  } else if (abbrev === 'Failure' || abbrev === 'Partial Failure') {
    statusHtml = `<span class="module red blink">${esc((launch.status?.name ?? '').toUpperCase())}</span>`;
  } else {
    statusHtml = `<span class="module amber">${esc((launch.status?.name ?? '').toUpperCase())}</span>`;
  }

  const rows = [
    ['NAME:', esc(launch.name)],
    ['T-0 (LOCAL):', esc(fmtLocal(launch.net))],
    ['T-0 (UTC):', esc(fmtUTC(launch.net))],
    ['STATUS:', statusHtml],
    ['VEHICLE:', esc(vehicleName(launch))],
    ['PAD:', esc(launch.pad?.name ?? '')],
    ['LOCATION:', esc(launch.pad?.location?.name ?? '')],
    ['ORBIT:', esc(launch.mission?.orbit?.name ?? '')],
    ['TYPE:', esc(launch.mission?.type ?? '')],
    ['WEATHER GO:', launch.probability != null ? `${esc(String(launch.probability))}%` : ''],
  ].filter(([, v]) => v);

  const links = [
    ytId ? `<a href="https://www.youtube.com/watch?v=${ytId}" target="_blank" rel="noopener">[ WATCH WEBCAST ]</a>` : null,
    launch.pad?.map_url ? `<a href="${esc(launch.pad.map_url)}" target="_blank" rel="noopener">[ PAD MAP ]</a>` : null,
  ].filter(Boolean);

  el.innerHTML = `
    ${mediaHtml}

    <div class="detail-section">
      <div class="detail-title">[ MISSION.INFO ]</div>
      ${rows
        .map(
          ([k, v]) => `
      <div class="detail-row">
        <span class="detail-label">${k}</span>
        <span class="detail-value">${v}</span>
      </div>`
        )
        .join('')}
    </div>

    <div class="detail-section">
      <div class="detail-title">[ PAYLOAD.DETAILS ]</div>
      <div class="detail-desc">${esc(launch.mission?.description ?? 'NO DETAILS AVAILABLE IN DATABANKS.')}</div>
    </div>

    ${links.length ? `<div class="detail-links">${links.join('')}</div>` : ''}
  `;

  if (!FINISHED.has(abbrev)) {
    countdownEl.dataset.net = launch.net;
  } else {
    countdownEl.textContent = '';
    delete countdownEl.dataset.net;
  }
  tickCountdowns();
}

// ---------- events ----------

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    state.tab = tab.dataset.tab;
    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('is-active', t === tab);
      t.setAttribute('aria-selected', String(t === tab));
    });
    renderList();
  });
});

document.getElementById('search').addEventListener('input', (e) => {
  state.query = e.target.value;
  renderList();
});

document.getElementById('launch-list').addEventListener('click', (e) => {
  const item = e.target.closest('.launch-item');
  if (!item) return;
  state.selectedId = item.dataset.id;
  document.querySelectorAll('.launch-item').forEach((el) => el.classList.toggle('active', el === item));
  renderDetails();
});

document.getElementById('sync-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  await init({ force: true });
  btn.disabled = false;
});

// ---------- boot ----------

let refreshTimer = null;

async function init({ force = false } = {}) {
  try {
    const data = await loadLaunches({ force });
    state.upcoming = data.upcoming;
    state.past = data.past;
    state.meta = { source: data.source, ts: data.ts };
    if (!state.selectedId) state.selectedId = nextLaunch()?.id ?? null;

    document.getElementById('loading').style.display = 'none';
    renderApiStatus();
    renderStats();
    renderList();
    renderDetails();
  } catch (err) {
    console.error(err);
    state.meta = { source: 'error', ts: Date.now() };
    renderApiStatus();
    const loading = document.getElementById('loading');
    loading.style.display = '';
    loading.className = 'loading-overlay is-error';
    loading.innerHTML = `
      <span>[ SYSTEM FAILURE: API UNAVAILABLE ]</span>
      <span class="sub">${esc(err.message ?? 'UNKNOWN ERROR')} — PRIMARY AND MIRROR UPLINKS UNREACHABLE</span>
      <button class="retry" id="retry-btn">[ RETRY UPLINK ]</button>
    `;
    document.getElementById('retry-btn').addEventListener('click', () => {
      loading.className = 'loading-overlay';
      loading.innerHTML = '<span>[ INITIALIZING SYSTEM... ]</span>';
      init({ force: true });
    });
  } finally {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => init(), CACHE_TTL + 5000);
  }
}

setInterval(() => {
  tickClock();
  tickCountdowns();
}, 1000);
tickClock();
init();
