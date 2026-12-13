// analytics.js — Progress (menu: "Progress"): Overview · Exercises · History
//
// Training is measured in working sets (the volume measure the research uses),
// strength in estimated 1RM per exercise. Tonnage (sets × reps × kg) is left out
// on purpose: summed across different lifts it says more about which day it was
// than about progress.

import { db, getAllLogs, getAppState, getActiveProgram } from './db.js';

const { ref, computed, watch, onMounted, onUnmounted, nextTick } = Vue;

// ── Formatting ────────────────────────────────────────────────────────────────
const DAY_MS = 864e5;
const THIS_YEAR = new Date().getFullYear();

const fmtDate = d => new Date(d).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', ...(new Date(d).getFullYear() !== THIS_YEAR && { year: 'numeric' }) });
const fmtDay = d => new Date(d).toLocaleDateString('en-GB', {
  weekday: 'short', day: 'numeric', month: 'short', ...(new Date(d).getFullYear() !== THIS_YEAR && { year: 'numeric' }) });
function fmtNum(v, decimals = 0) {
  if (v == null || Number.isNaN(v)) return '–';
  return Number(v).toLocaleString('en-GB', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}
const fmtKg = w => w == null ? '–' : Number(w).toLocaleString('en-GB', { maximumFractionDigits: 2 });
// Same as the session screens: reps first, no unit
const fmtLoad = s => s.weight ? `${s.reps} × ${fmtKg(s.weight)}` : `${s.reps} reps`;
const fmtSigned = (v, d = 0) => v == null ? '' : (v > 0 ? '+' : v < 0 ? '−' : '±') + fmtNum(Math.abs(v), d);
const mean = arr => {
  const v = arr.filter(x => x != null && !Number.isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const sum = arr => arr.reduce((a, b) => a + (b || 0), 0);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// ── Data hygiene ──────────────────────────────────────────────────────────────
// Sessions logged before the idle-gap fix could record days of wall-clock time.
// Anything beyond these limits is not real training time.
const MAX_SESSION_MIN = 4 * 60;
const MAX_SET_MS      = 10 * 60 * 1000;
const MAX_REST_MS     = 15 * 60 * 1000;

const validSetMs  = ms => ms > 0 && ms <= MAX_SET_MS;
const validRestMs = ms => ms > 0 && ms <= MAX_REST_MS;

// Trust the recorded duration when plausible, otherwise rebuild it from set timings
function sessionMinutes(log) {
  const d = log.totalDuration;
  if (d != null && d >= 0 && d <= MAX_SESSION_MIN) return d;
  let ms = validRestMs(log.warmupMs) ? log.warmupMs : 0;
  for (const el of (log.exerciseLogs || [])) {
    for (const s of (el.sets || [])) {
      if (validSetMs(s.setDurationMs)) ms += s.setDurationMs;
      if (validRestMs(s.restDurationMs)) ms += s.restDurationMs;
    }
  }
  return ms ? Math.round(ms / 60000) : null;
}

const workSets = el => (el.sets || []).filter(s => !s.skipped);
// Epley estimate; above ~12 reps it stops meaning much
const e1rm = s => (s.reps > 0 && s.reps <= 12 && s.weight > 0) ? s.weight * (1 + s.reps / 30) : null;
const bestOf = (sets, f) => { const v = sets.map(f).filter(x => x != null); return v.length ? Math.max(...v) : null; };

// One derived record per logged session
function summarize(log, nameById) {
  // Exercises the user touched (incl. skipped sets); untouched ones are noise
  const exercises = (log.exerciseLogs || [])
    .filter(el => (el.sets || []).length)
    .map(el => ({ ...el, work: workSets(el) }));
  const performed = exercises.filter(el => el.work.length);
  const all = performed.flatMap(el => el.work);
  const ev = log.evaluation || {};
  return {
    id: log.id,
    date: new Date(log.startedAt),
    name: log.sessionName || nameById.get(log.templateId) || 'Session',
    cycle: log.cycleNumber ?? null,
    exercises,
    performedCount: performed.length,
    sets: all.length,
    avgRpe: mean(all.map(s => s.rpe)),
    minutes: sessionMinutes(log),
    warmupMin: validRestMs(log.warmupMs) ? Math.max(1, Math.round(log.warmupMs / 60000)) : null,
    ev,
    empty: all.length === 0,
  };
}

const startOfDay = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
// "22–27 Nov", "28 Oct – 3 Nov" or a single date
function fmtRange(a, b) {
  if (a.toDateString() === b.toDateString()) return fmtDate(a);
  if (a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()) return `${a.getDate()}–${fmtDate(b)}`;
  return `${fmtDate(a)} – ${fmtDate(b)}`;
}

// Tiny inline trend line: fixed pixel box, so the end dot stays round
const SPARK_W = 88, SPARK_H = 28, SPARK_W_SM = 56;
function spark(vals, w = SPARK_W) {
  if (vals.length < 2) return null;
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1, p = 3;
  const pts = vals.map((v, i) => [p + i * (w - 2 * p) / (vals.length - 1), SPARK_H - p - (v - lo) / span * (SPARK_H - 2 * p)]);
  return { w, line: pts.map(q => q.map(n => n.toFixed(1)).join(',')).join(' '), end: pts[pts.length - 1] };
}

// ── Chart styling ─────────────────────────────────────────────────────────────
const FONT = 'Inter, system-ui, sans-serif';
// Colours follow the current theme/accent (appearance.js); refreshed each
// time a chart config is built so dark mode and accent changes apply.
let ACCENT = '#7D9B76', ACCENT_DARK = '#5C7A54', GRID = '#F0EDE8', TICK = '#B5B0AA';
let TOP_LINE = '#8A847C', SET_BAR = ACCENT + '38', SET_BAR_HOVER = ACCENT + '66';
function refreshPalette() {
  const css = getComputedStyle(document.documentElement);
  const v = name => css.getPropertyValue(name).trim();
  ACCENT = v('--accent') || ACCENT;
  ACCENT_DARK = v('--accent-dark') || ACCENT_DARK;
  GRID = v('--border') || GRID;
  TICK = v('--text-muted') || TICK;
  TOP_LINE = v('--text-secondary') || TOP_LINE;
  SET_BAR = ACCENT + '38';
  SET_BAR_HOVER = ACCENT + '66';
  tickFont.color = TICK;
}
const TOOLTIP = {
  backgroundColor: 'rgba(44,42,39,0.96)',
  titleColor: '#FAF9F6',
  bodyColor: '#F3F1EC',
  footerColor: '#B5B0AA',
  titleFont: { size: 12, weight: '500', family: FONT },
  bodyFont: { size: 15, weight: '700', family: FONT },
  footerFont: { size: 12, weight: '400', family: FONT },
  padding: 12,
  cornerRadius: 10,
  caretPadding: 10,
  displayColors: false,
  titleMarginBottom: 6,
  footerMarginTop: 8,
  footerSpacing: 3,
};
const tickFont = { color: TICK, font: { size: 11, family: FONT } };

// Dashed guide under the hovered point so it's clear which session is read out
const hoverLine = {
  id: 'hoverLine',
  afterDatasetsDraw(chart) {
    const active = chart.tooltip?.getActiveElements?.();
    if (!active?.length) return;
    const { ctx, chartArea: { top, bottom } } = chart;
    const x = active[0].element.x;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(44,42,39,0.25)';
    ctx.stroke();
    ctx.restore();
  }
};

// Breaks longer than this are drawn dashed and labelled
const GAP_DAYS = 21;

// Calendar-aligned ticks (days, weeks or month starts) for a ms range
function dateTicks(min, max) {
  const span = (max - min) / DAY_MS;
  const out = [];
  if (span > 75) {
    const step = span > 400 ? 3 : span > 240 ? 2 : 1;
    const d = new Date(min); d.setDate(1); d.setHours(0, 0, 0, 0);
    for (d.setMonth(d.getMonth() + 1); d.getTime() <= max; d.setMonth(d.getMonth() + step)) out.push(d.getTime());
  } else {
    const step = span > 35 ? 14 : span > 12 ? 7 : span > 5 ? 2 : 1;
    const d = new Date(min); d.setHours(0, 0, 0, 0);
    if (step >= 7) while (d.getDay() !== 1) d.setDate(d.getDate() + 1);  // Mondays
    else d.setDate(d.getDate() + 1);
    for (; d.getTime() <= max; d.setDate(d.getDate() + step)) out.push(d.getTime());
  }
  return out;
}

// Linear x axis over timestamps, so time between sessions is to scale
function dateAxis(xs) {
  const lo = Math.min(...xs), hi = Math.max(...xs);
  const pad = Math.max((hi - lo) * 0.04, 1.5 * DAY_MS);
  const min = lo - pad, max = hi + pad, span = (max - min) / DAY_MS;
  return {
    type: 'linear', min, max,
    grid: { display: false },
    border: { display: false },
    afterBuildTicks: axis => { axis.ticks = dateTicks(min, max).map(value => ({ value })); },
    ticks: { ...tickFont, maxRotation: 0, autoSkip: false,
             callback: v => span > 75 ? new Date(v).toLocaleDateString('en-GB', { month: 'short' }) : fmtDate(v) },
  };
}
const valueAxis = (decimals, extra = {}) => ({
  grid: { color: GRID },
  border: { display: false },
  ticks: { ...tickFont, maxTicksLimit: 4, callback: v => fmtNum(v, decimals) },
  ...extra,
});

// Exercise progress: strength lines over a quiet strip of set counts
function comboConfig({ points, bodyweight }) {
  refreshPalette();
  const xs = points.map(p => p.date.getTime());
  const longGap = c => c.p1.parsed.x - c.p0.parsed.x > GAP_DAYS * DAY_MS;
  const main = bodyweight ? BODYWEIGHT_METRICS[0] : WEIGHTED_METRICS[0];
  const line = (m, extra) => ({
    type: 'line', label: m.label, yAxisID: 'y', order: 1,
    data: points.map((p, i) => { const v = m.value(p); return { x: xs[i], y: v == null ? null : +v }; }),
    cubicInterpolationMode: 'monotone', spanGaps: true, pointHitRadius: 14, ...extra,
  });
  const sets = points.map(p => p.sets.length);
  const datasets = [
    // The weight you lifted: the one line with points, solid while training
    line(main, {
      segment: { borderDash: c => longGap(c) ? [5, 5] : undefined, borderColor: c => longGap(c) ? ACCENT + '80' : undefined },
      borderColor: ACCENT, backgroundColor: ACCENT, borderWidth: 2.5,
      pointRadius: 3.5, pointHoverRadius: 6, pointBackgroundColor: ACCENT, pointBorderColor: '#fff', pointBorderWidth: 1.5,
    }),
  ];
  // Est. 1RM: a thin grey reference without points, same break rule
  if (!bodyweight) datasets.push(line(WEIGHTED_METRICS[1], {
    segment: { borderDash: c => longGap(c) ? [5, 5] : undefined, borderColor: c => longGap(c) ? TOP_LINE + '80' : undefined },
    borderColor: TOP_LINE, backgroundColor: TOP_LINE, borderWidth: 1.5,
    pointRadius: 0, pointHoverRadius: 4, pointBackgroundColor: TOP_LINE, pointBorderColor: '#fff', pointBorderWidth: 1.5,
  }));
  datasets.push({
    type: 'bar', label: 'Sets', yAxisID: 'sets', order: 2,
    data: points.map((p, i) => ({ x: xs[i], y: sets[i] })),
    backgroundColor: SET_BAR, hoverBackgroundColor: SET_BAR_HOVER, borderRadius: 3, barThickness: 8,
  });
  return {
    data: { datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      interaction: { mode: 'index', axis: 'x', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...TOOLTIP,
          bodyFont: { size: 13, weight: '600', family: FONT },
          callbacks: {
            title: items => `${points[items[0].dataIndex].session} · ${fmtDay(points[items[0].dataIndex].date)}`,
            label: item => item.dataset.label === 'Sets' ? plural(item.parsed.y, 'set')
              : `${item.dataset.label} ${fmtNum(item.parsed.y, bodyweight ? 0 : 1)}`,
            footer: items => {
              const i = items[0].dataIndex;
              const gap = i > 0 ? Math.round((xs[i] - xs[i - 1]) / DAY_MS) : 0;
              return [...points[i].sets.map(fmtSetLine), ...(gap > GAP_DAYS ? [`After a ${gap}-day break`] : [])];
            },
          }
        }
      },
      scales: {
        x: dateAxis(xs),
        y: valueAxis(0, { grace: '8%' }),
        // Set counts take the lower part, under the lines
        sets: { display: false, min: 0, max: Math.max(...sets) * 3 },
      },
    },
    plugins: [hoverLine],
  };
}
const fmtSetLine = (s, i) => `${i + 1}   ${fmtLoad(s)}  RPE ${s.rpe}`;

// Sets per cycle, the selected cycle drawn darker
// Nothing picked: every bar in the accent. Picked: that bar dark, the rest faded.
const barColors = (cycles, sel) => cycles.map((c, i) => sel == null ? ACCENT : i === sel ? ACCENT_DARK : ACCENT + '73');
// No hover colour: on a phone it would stick to the last bar tapped and look picked
const barHover = barColors;
function barConfig(cycles, sel, onPick) {
  refreshPalette();
  return {
    type: 'bar',
    data: {
      labels: cycles.map((c, i) => i),
      // One stacked segment per session, in the order they were done
      datasets: Array.from({ length: Math.max(...cycles.map(c => c.items.length)) }, (_, k) => ({
        data: cycles.map(c => c.items[k]?.sets ?? null),
        backgroundColor: barColors(cycles, sel),
        hoverBackgroundColor: barHover(cycles, sel),
        borderColor: '#FFFFFF',
        // A thin gap between sessions; only the bar's outer ends are rounded
        borderWidth: c => c.dataIndex != null && k < cycles[c.dataIndex].items.length - 1 ? { top: 2 } : 0,
        borderRadius: c => {
          const n = cycles[c.dataIndex]?.items.length ?? 0, r = 5;
          return { topLeft: k === n - 1 ? r : 0, topRight: k === n - 1 ? r : 0, bottomLeft: k === 0 ? r : 0, bottomRight: k === 0 ? r : 0 };
        },
        borderSkipped: false,
        maxBarThickness: 22,
      })),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 250 },
      onClick: (e, els) => { if (els.length) onPick(els[0].index); },
      onHover: (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
      plugins: {
        legend: { display: false },
        tooltip: {
          enabled: false,
        }
      },
      scales: {
        x: { stacked: true, grid: { display: false }, border: { display: false },
             ticks: { ...tickFont, maxRotation: 0, autoSkip: false,
                      callback: (v, i) => cycles[i].cycle ?? '' } },
        y: valueAxis(0, { beginAtZero: true, stacked: true }),
      },
    },
  };
}

// ── Exercise metrics ──────────────────────────────────────────────────────────
// Weighted lifts are tracked by the heaviest weight lifted (est. 1RM rides along
// as a quieter reference); bodyweight ones by their best set
const WEIGHTED_METRICS = [
  { key: 'top', label: 'Top weight', decimals: 1, value: p => bestOf(p.sets, s => s.weight || null) },
  { key: 'e1rm', label: 'Est. 1RM', decimals: 1, value: p => bestOf(p.sets, e1rm) },
  { key: 'rpe', label: 'Avg RPE', decimals: 1, value: p => mean(p.sets.map(s => s.rpe)) },
];
const BODYWEIGHT_METRICS = [
  { key: 'best', label: 'Best set', value: p => bestOf(p.sets, s => s.reps) },
  { key: 'reps', label: 'Total reps', value: p => sum(p.sets.map(s => s.reps)) },
  { key: 'rpe', label: 'Avg RPE', decimals: 1, value: p => mean(p.sets.map(s => s.rpe)) },
];

const SECTIONS = [
  { key: 'overview',  label: 'Overview' },
  { key: 'exercises', label: 'Exercises' },
  { key: 'history',   label: 'History' },
];
const CYCLES_SHOWN = 12;

const ICON_CHEVRON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M9 6l6 6-6 6"/></svg>`;
const ICON_BACK = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M15 6l-6 6 6 6"/></svg>`;

// Month cards turn on a 10px flick within a second; the page moves 1:1 with the finger
const CAL_SWIPE = { dist: 10, time: 1000 };

// Horizontal swipe on a card: calls back with +1 (newer, finger moved left) or −1.
// Vertical scrolling stays with the page (touch-action: pan-y in CSS).
const vSwipe = {
  mounted(el, binding) {
    let start = null;
    el._swipe = binding;
    el.addEventListener('pointerdown', e => { start = { x: e.clientX, y: e.clientY, t: e.timeStamp }; });
    el.addEventListener('pointerup', e => {
      if (!start) return;
      const dx = e.clientX - start.x, dy = e.clientY - start.y, dt = e.timeStamp - start.t;
      start = null;
      const t = el._swipe.modifiers?.cal ? CAL_SWIPE : { dist: 40, time: 800 };
      if (Math.abs(dx) < t.dist || Math.abs(dx) < Math.abs(dy) * 1.5 || dt > t.time) return;
      el._swiped = e.timeStamp;
      el._swipe.value(dx < 0 ? 1 : -1);
    });
    el.addEventListener('pointercancel', () => { start = null; });
    // A swipe that ends on a bar must not also count as a tap on it
    el.addEventListener('click', e => { if (el._swiped && e.timeStamp - el._swiped < 400) e.stopPropagation(); }, true);
  },
  updated(el, binding) { el._swipe = binding; },
};

// ── View ──────────────────────────────────────────────────────────────────────
export const AnalyticsView = {
  directives: { swipe: vSwipe },
  // Programme sessions, in order: the exercise list is grouped by them
  props: { templates: { type: Array, default: () => [] } },
  setup(props) {
    const loading = ref(true);
    const sessions = ref([]);        // summaries, oldest → newest
    // Always opens on Overview; History is reached from the tab or a calendar day
    const section = ref('overview');
    const selExId = ref(null);       // null = exercise list, else that exercise's page
    const expanded = ref(null);


    // Sessions with no working set (opened and ended) would distort every trend
    const trained = computed(() => sessions.value.filter(s => !s.empty));

    // ── Overview ─────────────────────────────────────────────────────────────
    // Training grouped by programme cycle, oldest → newest, the latest CYCLES_SHOWN.
    // A new cycle starts whenever the cycle number changes (also after switching programmes).
    const curCycle = ref(null);       // appState.currentCycleNumber, to tell if the last one is still running
    const cycleLen = ref(null);       // sessions per cycle in the active programme
    const planNames = ref([]);        // its session names, in order
    const allCycles = computed(() => {
      const out = [];
      for (const s of trained.value) {
        let c = out[out.length - 1];
        if (!c || c.cycle !== s.cycle) { c = { cycle: s.cycle, sets: 0, sessions: 0, items: [], from: s.date, to: s.date }; out.push(c); }
        c.sets += s.sets; c.sessions++; c.items.push({ id: s.id, name: s.name, date: s.date, sets: s.sets }); c.to = s.date;
      }
      const last = out[out.length - 1];
      // Still running when it is the current cycle and not all of its sessions are done
      if (last) last.current = last.cycle === curCycle.value && (!cycleLen.value || last.sessions < cycleLen.value);
      return out;
    });
    const cycles = computed(() => allCycles.value.slice(-CYCLES_SHOWN));

    // The top card shows totals over all cycles until a bar is picked (null).
    // Swiping walks the cycles; past the newest it comes back to the totals.
    const cycleSel = ref(null);
    const slideDir = ref('next');
    function setCycle(i, dir) {
      if (i === cycleSel.value) return;
      slideDir.value = dir;
      cycleSel.value = i;
    }
    function swipeCycle(d) {
      const n = cycles.value.length, i = cycleSel.value;
      if (i == null) { if (d < 0 && n) setCycle(n - 1, 'prev'); return; }
      const j = i + d;
      if (j >= n) setCycle(null, 'next');
      else if (j >= 0) setCycle(j, d > 0 ? 'next' : 'prev');
    }
    // Tapping the picked bar again goes back to the totals
    function tapCycle(i) { setCycle(cycleSel.value === i ? null : i, cycleSel.value == null || i > cycleSel.value ? 'next' : 'prev'); }
    const cycle = computed(() => {
      const cs = cycles.value, i = cycleSel.value;
      if (!cs.length) return null;
      if (i == null) {
        const all = allCycles.value, bySession = new Map();
        // Session names in programme order, then any others as they first appear
        for (const n of planNames.value) bySession.set(n, 0);
        for (const c of all) for (const it of c.items) bySession.set(it.name, (bySession.get(it.name) || 0) + it.sets);
        return {
          key: 'all',
          title: 'All cycles',
          note: `${plural(all.length, 'cycle')} · ${fmtRange(all[0].from, all[all.length - 1].to)}`,
          sets: sum(all.map(c => c.sets)),
          split: [...bySession].filter(([, v]) => v).map(([name, sets]) => ({ name, sets })),
        };
      }
      const c = cs[i];
      return {
        key: i,
        title: c.cycle != null ? `Cycle ${c.cycle}` : 'Sessions',
        current: c.current,
        sets: c.sets,
        // Sets per session; a running cycle also lists the sessions still to come
        split: [...c.items.map(it => ({ name: it.name, sets: it.sets })),
                ...(c.current ? planNames.value.slice(c.items.length).map(name => ({ name, sets: null })) : [])],
        note: c.current ? 'In progress' : fmtRange(c.from, c.to),
      };
    });

    // Training calendar, one month per page; swipe to go back in time
    const monthSel = ref(0);   // 0 = this month, 1 = last month, …
    const monthDir = ref('next');
    const monthsBack = computed(() => {
      if (!trained.value.length) return 0;
      const a = trained.value[0].date, b = new Date();
      return (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
    });
    function pickMonth(n) {
      n = Math.max(0, Math.min(monthsBack.value, n));
      if (n === monthSel.value) return;
      monthDir.value = n < monthSel.value ? 'next' : 'prev';
      monthSel.value = n;
    }
    function monthData(n) {
      const now = new Date();
      const m0 = new Date(now.getFullYear(), now.getMonth() - n, 1);
      const days = new Date(m0.getFullYear(), m0.getMonth() + 1, 0).getDate();
      const today = startOfDay(now).getTime();
      const trainedOn = new Map();
      for (const s of trained.value) {
        if (s.date.getFullYear() !== m0.getFullYear() || s.date.getMonth() !== m0.getMonth()) continue;
        const d = s.date.getDate();
        trainedOn.set(d, [...(trainedOn.get(d) || []), s]);
      }
      // Days of the months around it fill the grid, faded
      const lead = (m0.getDay() + 6) % 7, prevDays = new Date(m0.getFullYear(), m0.getMonth(), 0).getDate();
      const cells = Array.from({ length: lead }, (_, i) => ({ d: prevDays - lead + 1 + i, other: true }));
      for (let d = 1; d <= days; d++) {
        const t = new Date(m0.getFullYear(), m0.getMonth(), d).getTime();
        const list = trainedOn.get(d) || [];
        cells.push({ d, on: !!list.length, ids: list.map(x => x.id), names: list.map(x => x.name).join(', '), today: t === today, future: t > today });
      }
      for (let d = 1; cells.length < 42; d++) cells.push({ d, other: true });
      const sessionsN = [...trainedOn.values()].reduce((a, v) => a + v.length, 0);
      const elapsed = n === 0 ? now.getDate() : days;
      return {
        key: n,
        title: m0.toLocaleDateString('en-GB', { month: 'long', ...(m0.getFullYear() !== THIS_YEAR && { year: 'numeric' }) }),
        cells,
        sessions: sessionsN,
        perWeek: elapsed ? sessionsN / (elapsed / 7) : null,
      };
    }
    const month = computed(() => monthData(monthSel.value));
    // Older month on the left, newer on the right, so the pages follow the finger
    const calPages = computed(() => [monthSel.value + 1, monthSel.value, monthSel.value - 1]
      .map(k => k >= 0 && k <= monthsBack.value ? monthData(k) : null));

    // Calendar pager: the month follows the finger and settles on release
    const calDrag = ref(0), calAnim = ref(false), calPager = ref(null);
    let pg = null, calDraggedAt = 0;
    function calDown(e) {
      if (calAnim.value || (e.button && e.button !== 0)) return;
      pg = { x: e.clientX, y: e.clientY, t: e.timeStamp, lock: null, w: calPager.value?.offsetWidth || 320, trail: [] };
    }
    function calMove(e) {
      if (!pg) return;
      const dx = e.clientX - pg.x, dy = e.clientY - pg.y;
      if (!pg.lock) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        pg.lock = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (pg.lock === 'x') e.currentTarget.setPointerCapture?.(e.pointerId);
      }
      if (pg.lock !== 'x') return;
      let off = dx;
      // Resist past the first and last month
      if ((off > 0 && monthSel.value >= monthsBack.value) || (off < 0 && monthSel.value <= 0)) off *= 0.25;
      calDrag.value = Math.max(-pg.w, Math.min(pg.w, off));
      // Recent positions, to know how fast the page is moving when the finger lifts
      pg.trail.push({ x: calDrag.value, t: e.timeStamp });
      while (pg.trail.length > 2 && e.timeStamp - pg.trail[0].t > 80) pg.trail.shift();
    }
    // Ease the page to `to`, starting exactly at the finger's velocity v (px/ms) and
    // slowing to a stop, so letting go never speeds the page up. The curve is a cubic
    // with start slope sl and end slope 0: p(k) = sl·k + (3 − 2sl)·k² + (sl − 2)·k³.
    function settle(to, v, done) {
      const from = calDrag.value, dist = to - from, d = Math.abs(dist);
      const speed = Math.sign(v) === Math.sign(dist) ? Math.abs(v) : 0;
      // Start slope 1.5 makes the curve only slow down from the finger's speed, never
      // speed up: T = 1.5 × distance / speed (bounded; a still finger gets 260ms)
      const T = Math.max(160, Math.min(1000, speed > 0.02 ? 1.5 * d / speed : 260));
      const sl = d ? Math.min(3, speed * T / d) : 0;
      const t0 = performance.now();
      calAnim.value = true;
      const step = now => {
        const k = Math.min(1, (now - t0) / T);
        calDrag.value = from + dist * (sl * k + (3 - 2 * sl) * k * k + (sl - 2) * k * k * k);
        if (k < 1) requestAnimationFrame(step);
        else { done?.(); calAnim.value = false; }
      };
      requestAnimationFrame(step);
    }
    function calUp(e) {
      if (!pg) return;
      const p = pg; pg = null;
      if (p.lock !== 'x') return;
      calDraggedAt = e.timeStamp;
      const off = calDrag.value, dt = e.timeStamp - p.t, older = off > 0;
      const a = p.trail[0], b = p.trail[p.trail.length - 1];
      const v = a && b && b.t > a.t ? (b.x - a.x) / (b.t - a.t) : 0;
      const can = older ? monthSel.value < monthsBack.value : monthSel.value > 0;
      // A quick flick past the distance, or a long drag, turns the page;
      // flicking back the other way at the end cancels it
      const flickedBack = Math.sign(v) === -Math.sign(off) && Math.abs(v) > 0.3;
      const go = can && !flickedBack && ((Math.abs(off) >= CAL_SWIPE.dist && dt <= CAL_SWIPE.time) || Math.abs(off) > p.w * 0.4);
      settle(go ? (older ? p.w : -p.w) : 0, v, () => {
        if (go) { monthDir.value = older ? 'prev' : 'next'; monthSel.value += older ? 1 : -1; }
        calDrag.value = 0;
      });
    }
    // A drag that ends on a day must not open it
    function calClickGuard(e) { if (e.timeStamp - calDraggedAt < 400) e.stopPropagation(); }

    // Tapping a training day opens it in History, centred on screen
    function openDay(id) {
      if (!id) return;
      selExId.value = null;
      expanded.value = id;
      section.value = 'history';
      nextTick(() => requestAnimationFrame(() => {
        document.querySelector(`[data-sid="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }));
    }

    // How sessions felt in the month the calendar shows; swipes with it
    const inMonth = n => {
      const now = new Date(), m0 = new Date(now.getFullYear(), now.getMonth() - n, 1);
      return { m0, list: trained.value.filter(s => s.date.getFullYear() === m0.getFullYear() && s.date.getMonth() === m0.getMonth()) };
    };
    const feel = computed(() => {
      const cur = inMonth(monthSel.value).list, prev = inMonth(monthSel.value + 1);
      const prevName = prev.m0.toLocaleDateString('en-GB', { month: 'long' });
      const rows = [
        // Check-in answers, one row each and in the order they're asked;
        // no composites until the groupings are designed
        { label: 'Sleep', unit: 'h', decimals: 1, f: s => s.ev.sleepTime },
        { label: 'Sleep quality', of10: true, decimals: 1, f: s => s.ev.sleepQuality },
        { label: 'Recovery', of10: true, decimals: 1, f: s => s.ev.recovery },
        { label: 'Joint pain', of10: true, decimals: 1, f: s => s.ev.jointPain },
        { label: 'Stress', of10: true, decimals: 1, f: s => s.ev.preWorkoutStress },
        { label: 'Motivation', of10: true, decimals: 1, f: s => s.ev.motivation },
        { label: 'Session RPE', of10: true, decimals: 1, f: s => s.ev.overallSessionRpe },
        { label: 'Performance', of10: true, decimals: 1, f: s => s.ev.performance },
        { label: 'Enjoyment', of10: true, decimals: 1, f: s => s.ev.sessionEnjoyment },
        { label: 'Duration', unit: 'min', decimals: 0, f: s => s.minutes },
      ];
      const ok = v => v != null && !Number.isNaN(v);
      // Rows stay the same from month to month; a month without data shows a dash
      return rows.filter(r => trained.value.some(s => ok(r.f(s)))).map(r => {
        const vals = cur.map(r.f).filter(ok);
        const pv = mean(prev.list.map(r.f).filter(ok));
        return { ...r, spark: spark(vals), value: vals.length ? fmtNum(mean(vals), r.decimals) : '–',
          sub: pv == null ? `${plural(vals.length, 'session')}` : `${prevName} ${fmtNum(pv, r.decimals)}${r.unit ? ' ' + r.unit : ''}` };
      });
    });

    // ── Exercises ────────────────────────────────────────────────────────────
    const exercises = computed(() => {
      const map = new Map();
      for (const s of sessions.value) {
        for (const el of s.exercises) {
          if (!el.work.length) continue;
          if (!map.has(el.exerciseId)) map.set(el.exerciseId, { id: el.exerciseId, name: el.exerciseName, points: [] });
          const ex = map.get(el.exerciseId);
          ex.name = el.exerciseName;   // latest name wins after a rename
          ex.points.push({ date: s.date, session: s.name, sets: el.work });
        }
      }
      return [...map.values()].map(ex => {
        const bodyweight = ex.points.every(p => p.sets.every(s => !s.weight));
        const metric = (bodyweight ? BODYWEIGHT_METRICS : WEIGHTED_METRICS)[0];
        const series = ex.points.map(p => ({ date: p.date, v: metric.value(p) })).filter(x => x.v != null);
        const latest = series[series.length - 1];
        // Change over roughly the last month: against the last value at least 3 weeks older
        let base = null;
        if (latest) {
          const older = series.filter(x => x.date <= latest.date - GAP_DAYS * DAY_MS);
          base = older.length ? older[older.length - 1] : (series.length > 1 ? series[0] : null);
        }
        const last = ex.points[ex.points.length - 1];
        return {
          ...ex, bodyweight, metric,
          value: latest?.v ?? null,
          delta: latest && base ? latest.v - base.v : null,
          since: base?.date ?? null,
          spark: spark(series.slice(-12).map(x => x.v), SPARK_W_SM),
          lastDate: last.date,
          lastValue: metric.value(last),
          lastE1rm: bestOf(last.sets, e1rm),
          lastSets: last.sets.length,
        };
      }).sort((a, b) => b.lastDate - a.lastDate);
    });

    // Grouped the way the user meets them in the gym: one group per programme
    // session, rows in session order; exercises no longer in the programme last
    const exerciseGroups = computed(() => {
      const byId = new Map(exercises.value.map(e => [e.id, e]));
      const placed = new Set();
      const groups = [];
      for (const t of props.templates || []) {
        const rows = [];
        for (const te of t.exercises || []) {
          const e = byId.get(te.id);
          if (e && !placed.has(e.id)) { rows.push(e); placed.add(e.id); }
        }
        if (rows.length) groups.push({ key: t.id, name: t.name || 'Session', rows });
      }
      const rest = exercises.value.filter(e => !placed.has(e.id));
      if (rest.length) groups.push({ key: 'other', name: groups.length ? 'Not in programme' : 'Exercises', rows: rest });
      return groups;
    });

    const ex = computed(() => exercises.value.find(e => e.id === selExId.value) || null);
    const exSets = computed(() => ex.value ? sum(ex.value.points.map(p => p.sets.length)) : 0);

    const records = computed(() => {
      if (!ex.value) return [];
      const all = ex.value.points.flatMap(p => p.sets.map(s => ({ ...s, date: p.date })));
      const pick = (better) => all.reduce((a, s) => better(s, a) ? s : a, all[0]);
      const out = [];
      // Every record is listed, even when one set holds several of them
      if (!ex.value.bodyweight) {
        const best = pick((s, a) => (e1rm(s) || 0) > (e1rm(a) || 0));
        if (e1rm(best)) out.push({ label: 'Best est. 1RM', value: fmtNum(e1rm(best), 1), sub: `${fmtLoad(best)} · ${fmtDate(best.date)}` });
        const heavy = pick((s, a) => s.weight > a.weight || (s.weight === a.weight && s.reps > a.reps));
        out.push({ label: 'Heaviest set', value: fmtLoad(heavy), sub: fmtDate(heavy.date) });
      } else {
        const most = pick((s, a) => s.reps > a.reps);
        out.push({ label: 'Best set', value: fmtLoad(most), sub: fmtDate(most.date) });
      }
      // Best set of the latest session, to read against the records above
      const lastP = ex.value.points[ex.value.points.length - 1];
      const top = lastP.sets.reduce((a, s) => (s.weight || 0) > (a.weight || 0) || ((s.weight || 0) === (a.weight || 0) && s.reps > a.reps) ? s : a, lastP.sets[0]);
      out.push({ label: 'Last', value: fmtLoad(top), sub: fmtDate(lastP.date) });
      return out;
    });

    const recent = computed(() => ex.value ? [...ex.value.points].reverse().slice(0, 5) : []);

    function openExercise(id) { selExId.value = id; document.querySelector('.an')?.scrollTo?.(0, 0); }
    function closeExercise() { selExId.value = null; }

    // ── History ──────────────────────────────────────────────────────────────
    // Grouped by programme cycle, newest first; a new group starts whenever the cycle changes
    const historyCycles = computed(() => {
      const groups = [];
      for (const s of [...sessions.value].reverse()) {
        let g = groups[groups.length - 1];
        if (!g || g.cycle !== s.cycle) {
          g = { key: s.id, cycle: s.cycle, items: [], sessions: 0, sets: 0 };
          groups.push(g);
        }
        g.items.push(s);
        if (!s.empty) { g.sessions++; g.sets += s.sets; }
      }
      for (const g of groups) {
        g.range = fmtRange(g.items[g.items.length - 1].date, g.items[0].date);
      }
      return groups;
    });
    function toggle(id) { expanded.value = expanded.value === id ? null : id; }

    async function load() {
      loading.value = true;
      const [logs, templates, state, program] = await Promise.all([getAllLogs(), db.sessionTemplates.toArray(), getAppState(), getActiveProgram()]);
      const nameById = new Map(templates.map(t => [t.id, t.name]));
      curCycle.value = state?.currentCycleNumber ?? null;
      cycleLen.value = program?.sessionCount ?? null;
      planNames.value = program ? templates.filter(t => t.programId === program.id).sort((a, b) => a.sessionIndex - b.sessionIndex).map(t => t.name) : [];
      sessions.value = logs.map(l => summarize(l, nameById)).reverse();
      cycleSel.value = null;
      loading.value = false;
    }

    // ── Charts ───────────────────────────────────────────────────────────────
    const charts = {};
    function destroyCharts() { for (const k of Object.keys(charts)) { charts[k].destroy(); delete charts[k]; } }
    function draw(id, config) {
      const canvas = document.getElementById(id);
      if (canvas) charts[id] = new Chart(canvas, config);
    }

    function render() {
      // Charts are rebuilt on every switch; the canvas they drew on may be gone
      destroyCharts();
      nextTick(() => {
        if (loading.value) return;
        if (section.value === 'overview' && trained.value.length) draw('cy-chart', barConfig(cycles.value, cycleSel.value, tapCycle));
        if (section.value === 'exercises' && ex.value && ex.value.points.length > 1) {
          draw('ex-chart', comboConfig({ points: ex.value.points, bodyweight: ex.value.bodyweight }));
        }
      });
    }

    watch([section, selExId, loading], render);
    // Recolour bars in place when the selected cycle changes
    watch(cycleSel, i => {
      const c = charts['cy-chart'];
      if (!c) return;
      for (const ds of c.data.datasets) {
        ds.backgroundColor = barColors(cycles.value, i);
        ds.hoverBackgroundColor = barHover(cycles.value, i);
      }
      c.update('none');
    });
    // A tapped chart keeps its tooltip until you tap somewhere else
    function dismissTips(e) {
      for (const c of Object.values(charts)) {
        if (e.target === c.canvas || !c.tooltip?.getActiveElements?.().length) continue;
        c.setActiveElements([]);
        c.tooltip.setActiveElements([], { x: 0, y: 0 });
        c.update('none');
      }
    }
    onMounted(() => { load(); document.addEventListener('pointerdown', dismissTips, true); });
    onUnmounted(() => { destroyCharts(); document.removeEventListener('pointerdown', dismissTips, true); });

    return {
      loading, sessions, trained, section, SECTIONS,
      cycle, cycleSel, slideDir, swipeCycle, month, monthSel, monthDir, pickMonth, feel,
      calPages, calDrag, calAnim, calPager, calDown, calMove, calUp, calClickGuard, openDay,
      exercises, exerciseGroups, ex, exSets, records, recent, openExercise, closeExercise,
      historyCycles, expanded, toggle,
      fmtNum, fmtSigned, fmtDate, fmtDay, fmtLoad, plural, SPARK_W, SPARK_H, ICON_CHEVRON, ICON_BACK,
    };
  },
  template: `
    <div class="main-content an">
      <div v-if="loading" class="an-empty">Loading…</div>

      <div v-else-if="!sessions.length" class="an-empty">
        <p class="an-empty-title">No sessions yet</p>
        <p>Finish your first session to see your progress here.</p>
      </div>

      <template v-else>
        <div class="seg" role="tablist">
          <button v-for="s in SECTIONS" :key="s.key" role="tab" :aria-selected="section===s.key"
            :class="['seg-btn', section===s.key ? 'active' : '']" @click="section=s.key; selExId=null">{{ s.label }}</button>
        </div>

        <!-- ── OVERVIEW ─────────────────────────────────────────────────── -->
        <div v-if="section==='overview'" class="an-stack">
          <section v-if="cycle" class="card an-card an-swipe" v-swipe="swipeCycle">
            <Transition :name="'an-slide-' + slideDir" mode="out-in">
              <div :key="cycle.key">
                <div class="an-card-head">
                  <span class="label">{{ cycle.title }}</span>
                  <span class="an-head-note">{{ cycle.note }}</span>
                </div>
                <p class="an-hero">{{ cycle.sets }}<span class="an-hero-unit">{{ cycle.sets === 1 ? 'set' : 'sets' }}</span></p>
                <p class="an-facts an-facts--split">
                  <span v-for="(x, j) in cycle.split" :key="j" :class="{ todo: x.sets == null }">{{ x.name }} <b>{{ x.sets ?? '–' }}</b></span>
                </p>
              </div>
            </Transition>
            <div class="an-bars"><canvas id="cy-chart"></canvas></div>
          </section>

          <section class="card an-card an-cal-card" @pointerdown="calDown" @pointermove="calMove" @pointerup="calUp" @pointercancel="calUp" @click.capture="calClickGuard">
            <div ref="calPager" class="an-pager">
              <div class="an-pager-track" :style="{ transform: 'translateX(calc(-100% / 3 + ' + calDrag + 'px))' }">
                <div v-for="(m, k) in calPages" :key="m ? m.key : 'x' + k" class="an-pager-page">
                  <template v-if="m">
                    <div class="an-card-head">
                      <span class="label">{{ m.title }}</span>
                      <span class="an-head-note">{{ plural(m.sessions, 'session') }}<template v-if="m.perWeek != null"> · {{ fmtNum(m.perWeek, 1) }} a week</template></span>
                    </div>
                    <div class="an-cal an-cal--head" aria-hidden="true"><span v-for="(d, i) in ['M','T','W','T','F','S','S']" :key="i">{{ d }}</span></div>
                    <div class="an-cal">
                      <span v-for="(c, i) in m.cells" :key="i" :title="c.names" :role="c.on ? 'button' : null"
                        :class="['an-cal-day', { on: c.on, today: c.today, future: c.future, other: c.other }]"
                        @click="c.on && openDay(c.ids[0])">{{ c.d }}</span>
                    </div>
                  </template>
                </div>
              </div>
            </div>
          </section>

          <section v-if="feel.length" class="card an-card an-card--list an-swipe" v-swipe.cal="d => pickMonth(monthSel - d)">
            <Transition :name="'an-slide-' + monthDir" mode="out-in">
              <div :key="month.key">
                <div class="an-card-head">
                  <span class="label">How sessions felt</span>
                  <span class="an-head-note">{{ month.title }} average</span>
                </div>
                <div v-for="r in feel" :key="r.label" class="an-row">
                  <div class="an-row-main">
                    <p class="an-row-title">{{ r.label }}</p>
                    <p class="an-sub">{{ r.sub }}</p>
                  </div>
                  <svg class="an-spark" :width="SPARK_W" :height="SPARK_H" :viewBox="'0 0 ' + SPARK_W + ' ' + SPARK_H" aria-hidden="true">
                    <template v-if="r.spark">
                      <polyline :points="r.spark.line" />
                      <circle :cx="r.spark.end[0]" :cy="r.spark.end[1]" r="2.5" />
                    </template>
                  </svg>
                  <p class="an-row-value">{{ r.value }}<span v-if="r.unit && r.value !== '–'" class="an-unit">{{ r.unit }}</span></p>
                </div>
              </div>
            </Transition>
          </section>
        </div>

        <!-- ── EXERCISES ────────────────────────────────────────────────── -->
        <div v-else-if="section==='exercises'">
          <p v-if="!exercises.length" class="an-empty">No exercises with logged sets yet.</p>

          <!-- List: one card per programme session -->
          <div v-else-if="!ex" class="an-stack">
            <section v-for="(g, gi) in exerciseGroups" :key="g.key" class="card an-card an-card--list">
              <div class="an-card-head">
                <span class="label">{{ g.name }}</span>
                <span v-if="gi === 0" class="an-head-note">Last top weight</span>
              </div>
              <button v-for="e in g.rows" :key="e.id" type="button" class="an-row an-row--tap an-row--ex" @click="openExercise(e.id)">
                <div class="an-row-main">
                  <p class="an-row-title">{{ e.name }}</p>
                </div>
                <svg v-if="e.spark" class="an-spark" :width="e.spark.w" :height="SPARK_H" :viewBox="'0 0 ' + e.spark.w + ' ' + SPARK_H" aria-hidden="true">
                  <polyline :points="e.spark.line" />
                  <circle :cx="e.spark.end[0]" :cy="e.spark.end[1]" r="2.5" />
                </svg>
                <p class="an-row-value">{{ e.lastValue == null ? '–' : fmtNum(e.lastValue, e.bodyweight || Number.isInteger(e.lastValue) ? 0 : 1) }}</p>
                <span class="an-chev" v-html="ICON_CHEVRON"></span>
              </button>
            </section>
          </div>

          <!-- One exercise -->
          <div v-else class="an-stack">
            <button type="button" class="an-back" @click="closeExercise"><span v-html="ICON_BACK"></span>Exercises</button>
            <section class="card an-card">
              <h2 class="an-title an-title--tight">{{ ex.name }}</h2>
              <p class="an-sub">{{ plural(ex.points.length, 'session') }} · {{ plural(exSets, 'set') }} · last {{ fmtDate(ex.lastDate) }}</p>
              <!-- Last session's numbers; each label doubles as the chart key -->
              <div class="an-stats">
                <div>
                  <span class="label"><i class="an-key-line"></i>{{ ex.metric.label }}</span>
                  <p class="an-stat">{{ ex.lastValue == null ? '–' : fmtNum(ex.lastValue, ex.bodyweight || Number.isInteger(ex.lastValue) ? 0 : 1) }}<span v-if="ex.bodyweight" class="an-unit">reps</span></p>
                </div>
                <div v-if="!ex.bodyweight">
                  <span class="label"><i class="an-key-line an-key-line--top"></i>Est. 1RM</span>
                  <p class="an-stat">{{ ex.lastE1rm == null ? '–' : fmtNum(ex.lastE1rm, 1) }}</p>
                </div>
                <div>
                  <span class="label"><i class="an-key-bar"></i>Sets</span>
                  <p class="an-stat">{{ ex.lastSets }}</p>
                </div>
              </div>
              <div v-if="ex.points.length > 1" class="an-line"><canvas id="ex-chart"></canvas></div>
            </section>

            <section class="card an-card an-card--list">
              <div class="an-card-head"><span class="label">Records</span></div>
              <div v-for="r in records" :key="r.label" class="an-row">
                <div class="an-row-main">
                  <p class="an-row-title">{{ r.label }}</p>
                  <p class="an-sub">{{ r.sub }}</p>
                </div>
                <p class="an-row-value">{{ r.value }}</p>
              </div>
            </section>

            <section class="card an-card an-card--list">
              <div class="an-card-head"><span class="label">Recent sessions</span></div>
              <div v-for="(p, i) in recent" :key="i" class="an-row">
                <div class="an-row-main">
                  <p class="an-row-title">{{ fmtDay(p.date) }}</p>
                  <p class="an-sub">{{ p.session }}</p>
                </div>
                <div class="an-setlist">
                  <span v-for="(s, j) in p.sets" :key="j">{{ fmtLoad(s) }}<em>RPE {{ s.rpe }}</em></span>
                </div>
              </div>
            </section>
          </div>
        </div>

        <!-- ── HISTORY ──────────────────────────────────────────────────── -->
        <div v-else class="an-stack">
          <section v-for="g in historyCycles" :key="g.key">
            <div class="an-week-head">
              <span class="label">{{ g.cycle != null ? 'Cycle ' + g.cycle : 'Sessions' }}</span>
              <span class="an-head-note">{{ g.range }} · {{ plural(g.sets, 'set') }}</span>
            </div>
            <div class="card an-card an-card--list">
              <div v-for="s in g.items" :key="s.id" class="an-hist" :data-sid="s.id">
                <button type="button" class="an-row an-row--tap" :aria-expanded="expanded===s.id" @click="toggle(s.id)">
                  <div class="an-row-main">
                    <p class="an-row-title">{{ s.name }} <span class="an-row-date">{{ fmtDay(s.date) }}</span></p>
                    <p class="an-sub" v-if="s.empty">No sets logged</p>
                    <p class="an-sub" v-else>{{ s.minutes ? s.minutes + ' min · ' : '' }}{{ plural(s.performedCount, 'exercise') }} · {{ plural(s.sets, 'set') }}</p>
                  </div>
                  <span :class="['an-chev', { open: expanded===s.id }]" v-html="ICON_CHEVRON"></span>
                </button>
                <div v-if="expanded===s.id" class="an-hist-body">
                  <p v-if="s.warmupMin != null" class="an-facts"><span>Warm-up <b>{{ s.warmupMin }} min</b></span></p>
                  <div v-for="el in s.exercises" :key="el.exerciseId" class="an-hist-ex">
                    <p class="an-hist-name">{{ el.exerciseName }}</p>
                    <div v-for="(st, i) in el.sets" :key="i" :class="['an-set', { skipped: st.skipped }]">
                      <span class="an-set-num">{{ st.setNumber || i + 1 }}</span>
                      <span class="an-set-main">{{ st.skipped ? 'Skipped' : fmtLoad(st) }}</span>
                      <span v-if="!st.skipped" class="an-set-rpe">RPE {{ st.rpe }}</span>
                    </div>
                    <p v-if="el.note" class="an-note">“{{ el.note }}”</p>
                  </div>
                  <p v-if="!s.exercises.length" class="an-sub">This session was ended before any set was logged.</p>
                </div>
              </div>
            </div>
          </section>
        </div>
      </template>
    </div>
  `
};
