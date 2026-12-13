// session.js — Session tab (pre-session, active session, evaluation)

import {
  getAppState, patchAppState, getAllLogs,
  getLogsForTemplate, getLastLogForTemplate,
  addSessionLog, putSessionLog
} from './db.js';
import { DrumPicker, SetIndicator, useStopwatch, ValueWheel, vFooterSpace } from './components.js';
import { weeklyTrainingStats, getLeaderboard, readLeaderboardJoined, trainingStreakWeeks, detectPRs, sendChatMessage } from './sync.js';
import { buzz } from './appearance.js';

const { ref, reactive, computed, watch, onMounted, onUnmounted, nextTick } = Vue;

function genId() {
  return ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c =>
    (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
}

// Reopening a session after this much inactivity pauses the clock for the gap
const STALE_SESSION_MS = 60 * 60 * 1000;

const ICON_CHEVRON_DOWN = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M6 9l6 6 6-6"/></svg>`;

const ICON_TICK = `<svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;

// Phases that are restored when the Session tab is reopened mid-session
const RESUMABLE_PHASES = ['break', 'in-set', 'data-entry'];   // an old 'post-set' resumes as a break

function fmt2(n) { return String(n).padStart(2, '0'); }
function fmtSecs(s) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h > 0 ? `${h}:${fmt2(m)}:${fmt2(sec)}` : `${fmt2(m)}:${fmt2(sec)}`;
}

// ── Check-in questions ───────────────────────────────────────────────────────
// Every answer is a whole number from 0 to 10, with both ends named (sleep is
// counted in hours, 0 to 14, where 14 means 14 or more). Before the
// session: how the body arrives (sleep, recovery, pain since last time, stress,
// motivation). After: how the session went. `first` is the starting value the
// very first time; after that each question starts where it was last answered.
const LOW = 'Not at all', HIGH = 'Extremely';
export const BEFORE_QUESTIONS = [
  { key: 'sleepTime', q: 'How many hours did you sleep last night?', lo: 'None', hi: 'or more', first: 7, max: 14 },
  { key: 'sleepQuality', q: 'How well did you sleep?', lo: 'Very poorly', hi: 'Excellent', first: 5 },
  { key: 'recovery', q: 'How recovered do you feel?', lo: 'Not at all', hi: 'Fully', first: 5 },
  { key: 'jointPain', q: 'Any joint or tendon pain since your last workout?', lo: 'None', hi: 'Worst', first: 0 },
  { key: 'preWorkoutStress', q: 'How stressed do you feel?', lo: LOW, hi: HIGH, first: 5 },
  { key: 'motivation', q: 'How motivated are you to train?', lo: LOW, hi: HIGH, first: 5 },
];
export const AFTER_QUESTIONS = [
  { key: 'overallSessionRpe', q: 'How hard was the whole session?', lo: 'Rest', hi: 'Maximal', first: 5 },
  { key: 'performance', q: 'How did you perform compared to what you expected?', lo: 'Far worse', hi: 'Far better', first: 5 },
  { key: 'sessionEnjoyment', q: 'How much did you enjoy this session?', lo: LOW, hi: 'Very much', first: 5 },
];

// Last answer given to each question, newest session first
async function lastAnswers(keys) {
  const out = {};
  for (const log of await getAllLogs()) {
    const ev = log.evaluation || {};
    for (const k of keys) if (out[k] == null && typeof ev[k] === 'number') out[k] = ev[k];
    if (keys.every(k => out[k] != null)) break;
  }
  return out;
}

// One question per screen, same layout as set entry: progress segments on top,
// the question, a 0–10 wheel with its ends named, Skip / Next in the footer.
export const CheckIn = {
  props: {
    questions: Array,
    finishLabel: { type: String, default: 'Next' },
  },
  emits: ['done'],
  components: { ValueWheel },
  directives: { footerSpace: vFooterSpace },
  setup(props, { emit }) {
    const step = ref(0);
    const reached = ref(0);                 // furthest question seen; going back keeps later ones tappable
    const answers = reactive({});
    const starts = ref({});
    const val = ref(5);
    const skipRow = ref(0);
    const askSkipAll = ref(false);
    const ready = ref(false);
    const cur = computed(() => props.questions[step.value]);
    const last = computed(() => step.value === props.questions.length - 1);

    const startOf = q => {
      const v = answers[q.key] ?? starts.value[q.key] ?? q.first;
      return Math.min(q.max ?? 10, Math.max(0, v));
    };
    onMounted(async () => {
      starts.value = await lastAnswers(props.questions.map(q => q.key));
      val.value = startOf(cur.value);
      ready.value = true;
    });

    function go(i) {
      if (i >= props.questions.length) { emit('done', { ...answers }); return; }
      step.value = i;
      reached.value = Math.max(reached.value, i);
      val.value = startOf(cur.value);
    }
    function next() { answers[cur.value.key] = val.value; skipRow.value = 0; go(step.value + 1); }
    function skip() {
      if (++skipRow.value >= 2) { askSkipAll.value = true; return; }
      answers[cur.value.key] = null;
      go(step.value + 1);
    }
    function skipAll() {
      for (let i = step.value; i < props.questions.length; i++) answers[props.questions[i].key] = null;
      askSkipAll.value = false;
      emit('done', { ...answers });
    }
    function keepGoing() { askSkipAll.value = false; skipRow.value = 0; }
    function jump(i) { skipRow.value = 0; go(i); }
    return { step, reached, answers, cur, last, val, ready, askSkipAll, next, skip, skipAll, keepGoing, jump };
  },
  template: `
    <div class="entry checkin">
      <!-- Progress segments; tap one already seen to jump to it -->
      <div class="checkin-steps">
        <button v-for="(q, i) in questions" :key="q.key" type="button" class="checkin-step" :disabled="i === step || i > reached" @click="jump(i)"
          :aria-label="'Question ' + (i + 1) + ' of ' + questions.length" :aria-current="i === step ? 'step' : null">
          <i :class="i === step ? 'active' : q.key in answers ? (answers[q.key] == null ? 'skipped' : 'done') : ''"></i>
        </button>
      </div>
      <div v-if="ready" class="entry-body checkin-body">
        <div class="checkin-q">
          <h2>{{ cur.q }}</h2>
        </div>
        <div class="checkin-scale">
          <ValueWheel :key="cur.key" v-model="val" :label="''" :step="1" :grain="1" :min="0" :max="cur.max ?? 10" :major="5" :px="120" :coast="3" :typeable="false" peek />
          <div class="checkin-ends" aria-hidden="true">
            <span><b>0</b>{{ cur.lo }}</span>
            <span><b>{{ cur.max ?? 10 }}</b>{{ cur.hi }}</span>
          </div>
        </div>
      </div>
      <div class="footer-bar-spacer" v-footer-space></div>
      <div class="footer-bar">
        <div class="flex gap-2">
          <button class="btn btn-outline" style="flex:1;" @click="skip">Skip</button>
          <button class="btn btn-accent" style="flex:2;" @click="next">{{ last ? finishLabel : 'Next' }}</button>
        </div>
      </div>
      <div v-if="askSkipAll" class="overlay-backdrop" @click.self="keepGoing">
        <div class="bottom-sheet">
          <p style="font-size:20px; font-weight:700; text-align:center; margin-bottom:16px;">Skip the remaining questions?</p>
          <button class="btn btn-accent mb-3" @click="skipAll">Skip all</button>
          <button class="btn btn-ghost" @click="keepGoing">Keep answering</button>
        </div>
      </div>
    </div>
  `
};

// ── No Program View ───────────────────────────────────────────────────────────
export const NoProgramView = {
  emits: ['go-setup'],
  template: `
    <div class="main-content" style="display:flex; flex-direction:column; justify-content:center; min-height:60vh;">
      <div class="card" style="text-align:center; padding:40px 28px;">
        <div style="font-size:48px; margin-bottom:20px;">🏋️</div>
        <h2 style="font-size:26px; font-weight:800; letter-spacing:-0.5px; margin-bottom:8px;">Still on the couch?</h2>
        <p style="font-size:16px; color:var(--text-secondary); margin-bottom:28px;">
          You don't have a programme yet.<br>Set one up and get to work.
        </p>
        <button class="btn btn-primary" @click="$emit('go-setup')">Configure training →</button>
      </div>
    </div>
  `
};

// ── Pre-Session View ──────────────────────────────────────────────────────────
export const PreSessionView = {
  props: { tpl: Object, appState: Object },
  emits: ['start', 'skip'],
  directives: { footerSpace: vFooterSpace },
  setup(props) {
    const lastDate = ref(null);
    const week = ref(null);
    const rank = ref(null);
    const streak = ref(0);
    onMounted(async () => {
      if (!props.tpl?.id) return;   // guard: null template means DB is in bad state
      const last = await getLastLogForTemplate(props.tpl.id);
      lastDate.value = last ? new Date(last.startedAt) : null;
      const allLogs = await getAllLogs();
      week.value = weeklyTrainingStats(allLogs);
      streak.value = trainingStreakWeeks(allLogs);
      if (readLeaderboardJoined()) {
        try {
          const board = await getLeaderboard(week.value.weekStart);
          const i = board.rows.findIndex(r => r.user_id === board.userId);
          if (i >= 0) rank.value = i + 1;
        } catch { /* rank chip is optional */ }
      }
    });
    const lastDateStr = computed(() => {
      if (!lastDate.value) return 'First time';
      return lastDate.value.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
    });
    const weekTime = computed(() => {
      if (!week.value) return '';
      const h = Math.floor(week.value.minutes / 60), m = week.value.minutes % 60;
      return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
    });
    return { lastDateStr, week, weekTime, rank, streak };
  },
  template: `
    <div class="main-content" style="display:flex; flex-direction:column; justify-content:center; min-height:60vh;">
      <div class="card pre-card" style="padding:32px 24px; margin-bottom:16px;">
        <p class="text-xs text-secondary" style="font-weight:700; letter-spacing:1.5px; text-transform:uppercase; margin-bottom:8px;">
          Cycle {{ appState.currentCycleNumber }}
        </p>
        <h2 style="font-size:28px; font-weight:800; letter-spacing:-0.5px; line-height:1.2; margin-bottom:8px;">
          {{ tpl.name }}
        </h2>
        <p class="text-sm text-secondary" style="margin-bottom:24px;">
          Last performed: <strong>{{ lastDateStr }}</strong>
        </p>
        <div v-if="week" class="week-chips" style="margin:0 0 20px;">
          <span class="week-chip">This week <b>{{ week.workouts }} workout{{ week.workouts === 1 ? '' : 's' }}</b></span>
          <span class="week-chip"><b>{{ weekTime }}</b> trained</span>
          <span v-if="rank" class="week-chip">Leaderboard <b>#{{ rank }}</b></span>
          <span v-if="streak >= 2" class="week-chip">🔥 <b>{{ streak }}-week</b> streak</span>
        </div>
        <div style="background:var(--bg-card-alt); border-radius:var(--radius-sm); padding:14px;">
          <p class="text-xs text-muted mb-2" style="font-weight:700; letter-spacing:1px; text-transform:uppercase;">Exercises</p>
          <div v-for="ex in tpl.exercises" :key="ex.id" class="flex items-center gap-2" style="padding:4px 0;">
            <span style="font-size:15px; font-weight:500;">{{ ex.name }}</span>
            <span class="text-xs text-muted">{{ ex.defaultSets }} sets</span>
          </div>
        </div>
      </div>
      <div class="footer-bar-spacer" v-footer-space></div>
      <div class="footer-bar">
        <div class="flex gap-2">
          <button class="btn btn-outline" style="flex:1;" @click="$emit('skip')">Skip</button>
          <button class="btn btn-accent" style="flex:2;" @click="$emit('start')">Let's do it</button>
        </div>
      </div>
    </div>
  `
};

// ── Active Session ───────────────────────────────────────────────────────────
export const ActiveSessionView = {
  props: { tpl: Object, appState: Object, preEval: Object },
  emits: ['session-done', 'leave'],
  components: { DrumPicker, SetIndicator, ValueWheel, CheckIn },
  directives: { footerSpace: vFooterSpace },
  setup(props, { emit }) {
    // ── Session-level state ────────────────────────────────────────────────────
    const phase = ref('break');     // 'break' | 'in-set' | 'data-entry' | 'eval'
    const exIdx = ref(0);           // current exercise index
    const showExList = ref(false);

    // Timers
    const sessionSecs = ref(0);
    const phaseSecs = ref(0);
    let sessionTimer = null;
    let phaseTimer = null;
    let phaseStart = Date.now();
    let sessionStart = Date.now();
    let pausedMs = 0;                 // idle time excluded from the session clock

    // ── Resume or start fresh ──────────────────────────────────────────────────
    const sessionLog = ref(null);         // the in-progress log object
    const prevLogs = ref([]);          // completed logs for this template, newest first

    // Per-exercise notes (ref map)
    const notes = ref({});           // exerciseId -> string

    // Drum values for current data-entry card
    const drumMass = ref(0);
    const drumReps = ref(8);
    const drumRpe = ref(7);

    // Previous set data for current exercise+set
    const prevSetData = ref(null);
    let lastSetDurationMs = 0;

    // Completed sets per exerciseId
    const completedSets = ref({});           // exerciseId -> [set objects]

    // ── Sorted exercises ───────────────────────────────────────────────────────
    // Starts as the programme's order; picking another exercise rearranges this
    // session only. Started exercises always come first, in the order started.
    const exOrder = ref([]);         // exercise ids, empty = programme order
    const exercises = computed(() => {
      const exs = [...(props.tpl.exercises || [])];
      exs.sort((a, b) => a.order - b.order);
      const rank = id => { const i = exOrder.value.indexOf(id); return i < 0 ? exOrder.value.length : i; };
      return exs.sort((a, b) => rank(a.id) - rank(b.id));
    });
    const isStarted = ex => (completedSets.value[ex.id] || []).length > 0;
    const isComplete = ex => (completedSets.value[ex.id] || []).length >= (ex.defaultSets || 3);
    // Left with "Next exercise": never offered again automatically
    const closedIds = ref([]);
    const curEx = computed(() => exercises.value[exIdx.value] || null);

    // sets for current exercise
    const curSets = computed(() => completedSets.value[curEx.value?.id] || []);
    const curSetNum = computed(() => curSets.value.length); // 0-based index of NEXT set

    // One group per exercise, one entry per set: 'done' | 'skipped' | 'active' | ''
    const progressGroups = computed(() => exercises.value.map((ex, i) => {
      const logged = completedSets.value[ex.id] || [];
      const current = i === exIdx.value;
      const total = current ? totalSets.value : Math.max(logged.length, ex.defaultSets || 3);
      const sets = Array.from({ length: total }, (_, k) =>
        k < logged.length ? (logged[k].skipped ? 'skipped' : 'done')
          : current && k === logged.length ? 'active' : '');
      return { id: ex.id, name: ex.name, current, complete: logged.length >= total, started: logged.length > 0, sets };
    }));

    // Stepper geometry. Nodes are rendered in programme order, which never changes
    // during a session, and placed with transforms: moving a node in the DOM would
    // cut its transition short.
    const trackW = ref(0);
    const trackReady = ref(false);   // transitions on, after the first placement
    let trackEl = null, trackRO = null;
    function setTrack(el) {
      if (el === trackEl) return;
      trackRO?.disconnect();
      trackEl = el;
      trackReady.value = false;
      if (!el) return;
      trackRO = new ResizeObserver(() => { trackW.value = el.clientWidth; });
      trackRO.observe(el);
      nextTick(() => {
        trackW.value = el.clientWidth;
        requestAnimationFrame(() => requestAnimationFrame(() => { trackReady.value = trackEl === el; }));
      });
    }
    const stepNodes = computed(() => {
      const groups = progressGroups.value;
      const place = new Map(groups.map((g, i) => [g.id, i]));
      return (props.tpl.exercises || []).map(ex => {
        const i = place.get(ex.id), g = groups[i];
        const w = g.current ? 14 + g.sets.length * 10 - 4 : g.complete ? 16 : 10;
        const h = g.current ? 20 : w;
        const f = groups.length > 1 ? i / (groups.length - 1) : 0.5;
        const x = f * (trackW.value - w);
        return { ...g, i, style: { width: w + 'px', height: h + 'px', marginTop: -h / 2 + 'px', transform: `translateX(${x}px)` },
                 hit: { transform: `translateX(${x + w / 2 - 22}px)` } };
      });
    });
    const stepLines = computed(() => {
      const n = progressGroups.value.length - 1;
      return progressGroups.value.slice(0, -1).map((g, i) => ({ i, done: g.complete && !g.current, style: { left: i * 100 / n + '%', width: 100 / n + '%' } }));
    });

    // sets allowed for current exercise
    const totalSets = computed(() => {
      if (!curEx.value) return 1;
      return Math.max(curSetNum.value + 1, curEx.value.defaultSets || 3);
    });

    // Set table rows: every planned set (plus any extra), last time beside today
    const setRows = computed(() => {
      if (!curEx.value) return [];
      return Array.from({ length: totalSets.value }, (_, n) => ({
        n: n + 1,
        last: getPrevSetForExercise(curEx.value.id, n),
        today: curSets.value[n] || null,
        current: n === curSetNum.value,
      }));
    });
    // The table shows three rows and scrolls inside itself; keep the set
    // that's up next (or the last one) in view
    const setRowsEl = ref(null);
    function revealSetRow() {
      nextTick(() => {
        const box = setRowsEl.value;
        if (!box) return;
        const row = box.children[Math.min(curSetNum.value, box.children.length - 1)];
        if (!row) return;
        box.scrollTop = Math.max(0, row.offsetTop + row.offsetHeight - box.clientHeight);
      });
    }
    watch(() => [curEx.value?.id, curSetNum.value, phase.value], revealSetRow);

    // ── Timer helpers ──────────────────────────────────────────────────────────
    function tickSession() { sessionSecs.value = Math.floor((Date.now() - sessionStart - pausedMs) / 1000); }
    const ringCircumference = 2 * Math.PI * 92;
    const ringOffset = computed(() =>
      ringCircumference * (1 - (phaseSecs.value % 60) / 60));

    function tickPhase() { phaseSecs.value = Math.floor((Date.now() - phaseStart) / 1000); }
    function resetPhase() {
      phaseStart = Date.now();
      phaseSecs.value = 0;
      try { localStorage.setItem('gymus_phase_start', phaseStart.toString()); } catch {}
    }

    // Nothing logged yet → the current break is the warm-up
    const isWarmup = computed(() =>
      phase.value === 'break' && Object.values(completedSets.value).every(sets => !sets?.length));

    function startTimers() {
      sessionTimer = setInterval(tickSession, 500);
      phaseTimer = setInterval(tickPhase, 500);
    }

    // A session left open for hours (app closed or backgrounded mid-workout) must
    // not count that gap as training time, otherwise duration/rest charts blow up.
    function absorbIdleGap() {
      const log = sessionLog.value;
      if (!log) return false;
      // Every Ready/Done/set writes gymus_phase_start, so it marks the last interaction
      let lsPhaseStart = 0;
      try { lsPhaseStart = parseInt(localStorage.getItem('gymus_phase_start'), 10) || 0; } catch {}
      const lastActive = Math.max(
        new Date(log.lastActiveAt || log.startedAt).getTime(),
        log.ui?.phaseStartedAt || 0,
        lsPhaseStart
      );
      const idleMs = Date.now() - lastActive;
      if (idleMs <= STALE_SESSION_MS) return false;
      pausedMs += idleMs;
      log.pausedMs = pausedMs;
      log.lastActiveAt = new Date().toISOString();
      return true;
    }

    async function onVisibility() {
      if (document.visibilityState !== 'visible' || evalPhase.value) return;
      if (absorbIdleGap()) {
        resetPhase();
        tickSession();
        await persist();
      }
    }
    document.addEventListener('visibilitychange', onVisibility);

    onUnmounted(() => {
      clearInterval(sessionTimer); clearInterval(phaseTimer);
      trackRO?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    });

    // ── Prev data helpers ──────────────────────────────────────────────────────
    const findExLog = (log, exerciseId) => (log.exerciseLogs || []).find(e => e.exerciseId === exerciseId);
    const wasPerformed = el => (el?.sets || []).some(s => !s.skipped);

    // Most recent real (non-skipped) attempt at this set; skipped sets and
    // exercises left out of an ended-early session fall back to older sessions
    function getPrevSetForExercise(exerciseId, setIndex) {
      for (const log of prevLogs.value) {
        const set = findExLog(log, exerciseId)?.sets?.[setIndex];
        if (set && !set.skipped) return set;
      }
      return null;
    }

    // Exercise log from the last session where it was actually performed.
    // An empty note there is kept: the user cleared it on purpose.
    function getPrevExLog(exerciseId) {
      for (const log of prevLogs.value) {
        const el = findExLog(log, exerciseId);
        if (wasPerformed(el)) return el;
      }
      return null;
    }

    function loadDrumDefaults(exerciseId, setIndex) {
      const prevSet = getPrevSetForExercise(exerciseId, setIndex);
      // Nothing to go by from earlier sessions: carry on from today's last real set
      const start = prevSet || (completedSets.value[exerciseId] || []).filter(s => !s.skipped).pop();
      drumMass.value = start?.weight ?? 0;
      drumReps.value = start?.reps ?? 8;
      drumRpe.value = start?.rpe ?? 7;
      prevSetData.value = prevSet;
    }

    // ── Mount: resume or new ───────────────────────────────────────────────────
    onMounted(async () => {
      prevLogs.value = (await getLogsForTemplate(props.tpl.id)).reverse();
      const aState = await getAppState();
      const savedEntry = aState.activeSessionLog?.ui?.entry;

      if (aState.activeSessionLog) {
        // Auto-resume
        sessionLog.value = aState.activeSessionLog;
        sessionStart = new Date(sessionLog.value.startedAt).getTime();
        pausedMs = sessionLog.value.pausedMs || 0;
        const stale = absorbIdleGap();
        // Reconstruct completedSets
        for (const el of (sessionLog.value.exerciseLogs || [])) {
          completedSets.value[el.exerciseId] = el.sets || [];
          notes.value[el.exerciseId] = el.note || '';
        }
        exOrder.value = (sessionLog.value.exerciseLogs || []).map(el => el.exerciseId);
        const ui = sessionLog.value.ui;
        closedIds.value = ui?.closedIds || [];
        if (ui && exercises.value[ui.exIdx]) {
          // Resume exactly where the user left off (tab switch, reload)
          exIdx.value = ui.exIdx;
          phase.value = RESUMABLE_PHASES.includes(ui.phase) ? ui.phase : 'break';
          lastSetDurationMs = ui.lastSetDurationMs || 0;
          phaseStart = ui.phaseStartedAt || Date.now();
        } else {
          // Legacy log without UI state: first incomplete exercise, in break
          const incomplete = exercises.value.findIndex(ex => {
            const done = (completedSets.value[ex.id] || []).length;
            return done < (ex.defaultSets || 3);
          });
          exIdx.value = incomplete >= 0 ? incomplete : 0;
          phase.value = 'break';
          let saved = null;
          try { saved = localStorage.getItem('gymus_phase_start'); } catch {}
          phaseStart = parseInt(saved, 10) || Date.now();
        }
        if (stale) {
          // Idle gap was excluded from the session clock; don't count it as an
          // in-progress set either
          if (phase.value === 'in-set') phase.value = 'break';
          resetPhase();
          await persist();
        }
        tickPhase();
      } else {
        // New session
        sessionLog.value = {
          templateId: props.tpl.id,
          cycleNumber: props.appState.currentCycleNumber,
          sessionIndex: props.appState.currentSessionIndex,
          startedAt: new Date().toISOString(),
          lastActiveAt: new Date().toISOString(),
          pausedMs: 0,
          endedAt: null,
          totalDuration: null,
          skipped: false,
          evaluation: { ...(props.preEval || {}) },
          warmupMs: null,
          exerciseLogs: []
        };
        resetPhase();
        await persist();
      }

      // Load note defaults from prev session
      for (const ex of exercises.value) {
        if (!notes.value[ex.id]) {
          const prevEl = getPrevExLog(ex.id);
          notes.value[ex.id] = prevEl?.note || '';
        }
      }

      await loadDrumDefaults(curEx.value?.id, curSetNum.value);
      if (phase.value === 'data-entry' && savedEntry) {
        drumMass.value = savedEntry.weight; drumReps.value = savedEntry.reps; drumRpe.value = savedEntry.rpe;
      }
      startTimers();
    });

    // ── Persist after every set ────────────────────────────────────────────────
    // Strip Vue reactivity before IndexedDB writes (structured clone can't serialize Proxy)
    function plain(obj) { return JSON.parse(JSON.stringify(obj)); }

    // Exercise logs in today's order. performedOrder (0-based) ranks the exercises
    // that had a real set; ones never performed get null.
    function buildExerciseLogs() {
      let performed = 0;
      return exercises.value.map(ex => {
        const sets = plain(completedSets.value[ex.id] || []);
        return {
          exerciseId: ex.id,
          exerciseName: ex.name,
          type: ex.type,
          performedOrder: sets.some(s => !s.skipped) ? performed++ : null,
          duration: null,
          note: notes.value[ex.id] || '',
          sets
        };
      });
    }

    async function persist() {
      const exerciseLogs = buildExerciseLogs();
      sessionLog.value.exerciseLogs = exerciseLogs;
      sessionLog.value.ui = { phase: phase.value, exIdx: exIdx.value, phaseStartedAt: phaseStart, lastSetDurationMs, closedIds: closedIds.value,
        entry: phase.value === 'data-entry' ? { weight: drumMass.value, reps: drumReps.value, rpe: drumRpe.value } : null };
      sessionLog.value.lastActiveAt = new Date().toISOString();
      await patchAppState({ activeSessionLog: plain(sessionLog.value) });
    }

    // ── Exercise navigation ────────────────────────────────────────────────────
    // The picker unfolds under the title, so the stepper above it stays visible
    const pickerAnchor = ref(null);
    const pickerTop = ref(0);        // viewport y where the panel starts
    const picking = ref(false);      // a choice is animating; ignore further taps
    let pickTimer = null;
    function placePicker() {
      if (pickerAnchor.value) pickerTop.value = Math.round(pickerAnchor.value.getBoundingClientRect().bottom);
    }
    function closePicker() {
      clearTimeout(pickTimer);
      picking.value = false;
      showExList.value = false;
    }
    function togglePicker() {
      if (showExList.value) { closePicker(); return; }
      placePicker();
      showExList.value = true;
    }
    function onPickerKey(e) { if (e.key === 'Escape' && showExList.value) closePicker(); }
    // Taps outside (header, menu) close it; taps on the backdrop are handled there
    function onOutside(e) {
      if (showExList.value && !e.target.closest?.('.picker-anchor, .picker-backdrop')) closePicker();
    }
    document.addEventListener('keydown', onPickerKey);
    document.addEventListener('pointerdown', onOutside);
    window.addEventListener('resize', placePicker);
    onUnmounted(() => {
      clearTimeout(pickTimer);
      document.removeEventListener('keydown', onPickerKey);
      document.removeEventListener('pointerdown', onOutside);
      window.removeEventListener('resize', placePicker);
    });

    async function goToExercise(idx) {
      if (picking.value) return;
      if (idx === exIdx.value) { closePicker(); return; }
      const picked = exercises.value[idx];
      closedIds.value = closedIds.value.filter(id => id !== picked.id);
      let movedInList = false;
      if (!isStarted(picked)) {
        // Bring it right behind the started ones; the rest keep their order
        const started = exercises.value.filter(isStarted);
        const rest = exercises.value.filter(ex => !isStarted(ex) && ex.id !== picked.id);
        exOrder.value = [...started, picked, ...rest].map(ex => ex.id);
        movedInList = idx !== started.length;
        idx = started.length;
      }
      exIdx.value = idx;
      // Let the row glide to its new place before the panel folds away
      picking.value = true;
      nextTick(placePicker);   // a longer name can make the title taller
      pickTimer = setTimeout(closePicker, movedInList ? 640 : 240);
      // Switching exercise during warm-up keeps the warm-up clock running
      if (!isWarmup.value) resetPhase();
      phase.value = 'break';
      // Use exercises.value[idx] directly — curEx computed may lag one tick
      const ex = exercises.value[idx];
      if (ex) await loadDrumDefaults(ex.id, (completedSets.value[ex.id] || []).length);
      await persist();
    }

    // ── Set controls ───────────────────────────────────────────────────────────
    // A set beyond the planned ones (after "Keep going") can be cancelled but
    // never skipped: skipping it would just reopen the End sheet, forever
    const extraSet = computed(() => !!curEx.value && curSetNum.value >= (curEx.value.defaultSets || 3));
    let breakStartedAt = 0;          // so a cancelled extra set gives the rest clock back

    async function onReady() {
      buzz(10);
      // Break between sets of the same exercise belongs to the previous set
      const last = curSets.value[curSets.value.length - 1];
      const restMs = Math.round(phaseSecs.value * 1000);
      breakStartedAt = phaseStart;
      if (isWarmup.value && sessionLog.value.warmupMs == null) sessionLog.value.warmupMs = restMs;
      phase.value = 'in-set';
      resetPhase();
      if (last && !last.skipped && !last.restDurationMs) last.restDurationMs = restMs;
      await persist();
    }

    async function onDone() {
      buzz([12, 40, 12]);
      lastSetDurationMs = Math.round(phaseSecs.value * 1000);
      phase.value = 'data-entry';
      resetPhase();
      await persist();
    }

    async function onSkipSet() {
      if (extraSet.value) return;
      const setNum = curSetNum.value + 1;
      let restMs = Math.round(phaseSecs.value * 1000);
      if (isWarmup.value && sessionLog.value.warmupMs == null) { sessionLog.value.warmupMs = restMs; restMs = 0; }
      const setObj = {
        setNumber: setNum, skipped: true, weight: 0, reps: 0, rpe: 0,
        setDurationMs: 0, restDurationMs: restMs
      };
      // A skip ends the exercise: this set and every planned set after it are
      // skipped (on the first set that's the whole exercise), so there is never
      // a second skip within one exercise
      const ex = curEx.value;
      if (!completedSets.value[ex.id]) completedSets.value[ex.id] = [];
      const sets = completedSets.value[ex.id];
      sets.push(setObj);
      for (let n = setNum + 1; n <= (ex.defaultSets || 3); n++)
        sets.push({ setNumber: n, skipped: true, weight: 0, reps: 0, rpe: 0, setDurationMs: 0, restDurationMs: 0 });
      resetPhase();
      await toNextExercise();
    }

    async function cancelExtraSet() {
      if (phase.value !== 'in-set' || !extraSet.value) return;
      phase.value = 'break';
      if (breakStartedAt) { phaseStart = breakStartedAt; try { localStorage.setItem('gymus_phase_start', phaseStart.toString()); } catch {} tickPhase(); }
      else resetPhase();
      await persist();
    }

    // Back from set entry: the set never ended, so its clock picks up where it was
    async function backToSet() {
      if (phase.value !== 'data-entry') return;
      phase.value = 'in-set';
      phaseStart -= lastSetDurationMs;
      try { localStorage.setItem('gymus_phase_start', phaseStart.toString()); } catch {}
      tickPhase();
      await persist();
    }

    async function saveSet() {
      if (phase.value !== 'data-entry') return;   // double tap
      const exerciseId = curEx.value.id;
      if (!completedSets.value[exerciseId]) completedSets.value[exerciseId] = [];
      completedSets.value[exerciseId].push({
        setNumber: curSetNum.value + 1,
        skipped: false,
        weight: drumMass.value,
        reps: drumReps.value,
        rpe: drumRpe.value,
        setDurationMs: lastSetDurationMs,
        restDurationMs: 0
      });
      if (curSetNum.value < (curEx.value.defaultSets || 3)) {
        phase.value = 'break';
        loadDrumDefaults(exerciseId, curSetNum.value);
        await persist();
      } else {
        await toNextExercise();   // the rest clock keeps running into the next exercise
      }
    }

    // Keep half-entered values safe from a reload
    let entryTimer = null;
    watch([drumMass, drumReps, drumRpe], () => {
      if (phase.value !== 'data-entry') return;
      clearTimeout(entryTimer);
      entryTimer = setTimeout(() => { if (phase.value === 'data-entry') persist(); }, 300);
    });
    onUnmounted(() => clearTimeout(entryTimer));

    // Weight 0 is a bodyweight set
    const fmtLoad = (reps, weight) => weight ? reps + ' × ' + weight : reps + (reps === 1 ? ' rep' : ' reps');

    // Next unfinished exercise after the current one; then any left half-done
    function findNext() {
      const open = exercises.value.map((ex, i) => ({ ex, i }))
        .filter(({ ex, i }) => i !== exIdx.value && !isComplete(ex) && !closedIds.value.includes(ex.id));
      return open.find(o => o.i > exIdx.value) || open[0] || null;
    }

    // After an exercise's last set: straight on to the next one. After the
    // session's last set, offer to finish; "Keep going" stays here, where Ready
    // adds an extra set.
    async function toNextExercise() {
      const exId = curEx.value.id;
      const next = findNext();
      phase.value = 'break';
      if (!closedIds.value.includes(exId)) closedIds.value.push(exId);
      if (next) {
        exIdx.value = next.i;
        await loadDrumDefaults(curEx.value?.id, curSetNum.value);
      }
      await persist();
      if (!next) askEndSession();
    }

    // ── End session ────────────────────────────────────────────────────────────
    const showEndOverlay = ref(false);
    function askEndSession() { showEndOverlay.value = true; }
    // Nothing logged yet: ending means skipping the session or coming back later
    const nothingLogged = computed(() => !Object.values(completedSets.value).some(sets => sets.some(st => !st.skipped)));
    async function leaveEmpty(how) {
      showEndOverlay.value = false;
      clearInterval(phaseTimer); clearInterval(sessionTimer);
      await patchAppState({ activeSessionLog: null });
      emit('leave', how);   // 'skip' moves on to the next session, 'later' keeps this one up next
    }

    // ── After-session check-in, then notes ────────────────────────────────────
    const evalPhase = ref(false);
    const showNotesStep = ref(false);
    const evalNotes = ref('');
    const afterAnswers = ref({});

    function startEval() {
      showEndOverlay.value = false;
      evalPhase.value = true;
      showNotesStep.value = false;
      clearInterval(phaseTimer); clearInterval(sessionTimer);
    }
    function afterDone(answers) { afterAnswers.value = answers; showNotesStep.value = true; }

    async function saveAndFinish() {
      const durationMin = Math.round(sessionSecs.value / 60);
      const { ui, ...logData } = sessionLog.value;
      const finalLog = plain({
        ...logData,
        sessionName: props.tpl.name,
        endedAt: new Date().toISOString(),
        totalDuration: durationMin,
        evaluation: { ...(sessionLog.value.evaluation || {}), ...afterAnswers.value, notes: evalNotes.value },
        exerciseLogs: buildExerciseLogs()
      });

      const prs = detectPRs(finalLog, await getAllLogs());
      if (sessionLog.value.id) {
        await putSessionLog({ ...finalLog, id: sessionLog.value.id });
      } else {
        await addSessionLog(finalLog);
      }

      // Advance session index
      const count = props.tpl._sessionCount || props.appState._totalSessions || 1;
      let nextIdx = props.appState.currentSessionIndex + 1;
      let nextCycle = props.appState.currentCycleNumber;
      if (nextIdx >= count) { nextIdx = 0; nextCycle++; }

      await patchAppState({ activeSessionLog: null, currentSessionIndex: nextIdx, currentCycleNumber: nextCycle });
      if (prs.length) {
        newPRs.value = prs;
        showPRs.value = true;
        buzz([60, 40, 60]);
        return; // session-done fires from the celebration screen
      }
      emit('session-done');
    }

    const newPRs = ref([]);
    const showPRs = ref(false);
    const prShared = ref(false);
    async function sharePRs() {
      const name = (() => { try { return localStorage.getItem('gymus-music-name') || ''; } catch { return ''; } })();
      if (!name) return;
      const lines = newPRs.value.map(pr => `${pr.name} ${pr.weight} kg (was ${pr.previous} kg)`);
      try {
        await sendChatMessage({ displayName: name, body: 'New PR! 🏆 ' + lines.join(', ') });
        prShared.value = true;
      } catch { /* chat optional */ }
    }
    function closePRs() { showPRs.value = false; emit('session-done'); }

    return {
      phase, exIdx, showExList, exercises, curEx, curSets, curSetNum, totalSets, progressGroups, stepNodes, stepLines, setTrack, trackReady, ICON_TICK, ICON_CHEVRON_DOWN,
      sessionSecs, phaseSecs, fmtSecs, isWarmup, ringCircumference, ringOffset,
      drumMass, drumReps, drumRpe, prevSetData,
      notes, completedSets,
      showEndOverlay, nothingLogged, leaveEmpty, showNotesStep, evalPhase, evalNotes, AFTER_QUESTIONS, afterDone,
      onReady, onDone, onSkipSet, cancelExtraSet, extraSet, saveSet, backToSet, fmtLoad,
      pickerAnchor, pickerTop, picking, togglePicker, closePicker,
      goToExercise, askEndSession, startEval, saveAndFinish,
      newPRs, showPRs, prShared, sharePRs, closePRs,
      getPrevSetForExercise, getPrevExLog, setRows, setRowsEl,
    };
  },
  template: `
  <div style="display:flex; flex-direction:column; height:100%;">

    <!-- ── PR CELEBRATION ─────────────────────────────────────────────────── -->
    <div v-if="showPRs" class="entry">
      <div class="entry-body" style="align-items:center; text-align:center;">
        <p style="font-size:56px; margin-bottom:8px;">🏆</p>
        <h2 style="font-size:26px; font-weight:800; margin-bottom:12px;">New personal record!</h2>
        <p v-for="pr in newPRs" :key="pr.exerciseId" class="text-base" style="line-height:1.6;">
          <b>{{ pr.name }}</b>: {{ pr.weight }} kg
          <span class="text-secondary">(was {{ pr.previous }} kg)</span>
        </p>
      </div>
      <div class="footer-bar-spacer" v-footer-space></div>
      <div class="footer-bar">
        <button v-if="!prShared" class="btn btn-outline mb-2" @click="sharePRs">Share to chat</button>
        <p v-else class="text-sm text-secondary mb-2" style="text-align:center;">Shared to chat 🎉</p>
        <button class="btn btn-accent" @click="closePRs">Done</button>
      </div>
    </div>

    <!-- ── AFTER-SESSION CHECK-IN, THEN NOTES ─────────────────────────────── -->
    <div v-else-if="evalPhase && showNotesStep" class="entry">
      <div class="entry-body" style="align-items:stretch;">
        <div class="checkin-q">
          <span class="label">Notes</span>
          <h2>Anything to remember about this session?</h2>
        </div>
        <textarea class="input" style="min-height:120px; resize:none;" v-model="evalNotes" placeholder="Optional"></textarea>
      </div>
      <div class="footer-bar-spacer" v-footer-space></div>
      <div class="footer-bar">
        <button class="btn btn-accent" @click="saveAndFinish">Save and finish</button>
      </div>
    </div>
    <CheckIn v-else-if="evalPhase" :questions="AFTER_QUESTIONS" finishLabel="Next" @done="afterDone" />

    <!-- ── DATA ENTRY PHASE (MASS / REPs / RPE) ───────────────────────────── -->
    <div v-else-if="phase==='data-entry'" class="entry">
      <div class="entry-sets" role="img" :aria-label="'Set ' + (curSetNum + 1) + ' of ' + totalSets">
        <i v-for="(st, si) in progressGroups[exIdx]?.sets" :key="si" :class="st"></i>
      </div>
      <div class="entry-body">
        <ValueWheel v-model="drumReps" label="Reps" :step="1" :max="100" :major="5" :px="40" tune="reps" />
        <ValueWheel v-model="drumMass" :label="drumMass ? 'Weight · kg' : 'Bodyweight'" :step="1.25" :grain="0.05" :max="500" :major="5" :coast="16" tune="weight" />
        <ValueWheel v-model="drumRpe" label="RPE" :step="0.5" :grain="0.5" :max="10" :major="1" :px="34" tune="rpe" />
        <p v-if="prevSetData" class="entry-last">Last time <b>{{ fmtLoad(prevSetData.reps, prevSetData.weight) }}</b> RPE {{ prevSetData.rpe }}</p>
        <p v-else class="entry-last">No previous data</p>
      </div>

      <div class="footer-bar-spacer" v-footer-space></div>
      <div class="footer-bar">
        <div class="flex gap-2">
          <button class="btn btn-outline" style="flex:1;" @click="backToSet">Back</button>
          <button class="btn btn-accent" style="flex:2;" @click="saveSet">{{ drumMass ? 'Save set' : 'Save as bodyweight' }}</button>
        </div>
      </div>
    </div>

    <!-- ── MAIN ACTIVE SESSION UI ─────────────────────────────────────────── -->
    <template v-else>

      <Teleport to="#header-right">
        <button class="header-end" @click="askEndSession">End</button>
      </Teleport>

      <!-- Scrollable area -->
      <div class="scrollable session-body" style="flex:1;">

        <!-- Exercise name: wraps freely; in a break, tap it to switch exercise -->
        <div class="picker-anchor" ref="pickerAnchor">
        <div class="ex-title">
          <button v-if="phase==='break'" :class="['ex-title-text', (curEx?.name || '').length > 18 && 'long']" @click="togglePicker" :aria-expanded="showExList">{{ curEx?.name }}<span :class="['ex-title-chev', showExList && 'open']" v-html="ICON_CHEVRON_DOWN"></span></button>
          <h2 v-else :class="['ex-title-text', (curEx?.name || '').length > 18 && 'long']">{{ curEx?.name }}</h2>
        </div>

        <!-- Whole session at a glance: a stepper of exercises; the current step
             opens up to show its sets, finished steps close with a tick -->
        <div class="stepper">
          <div :ref="setTrack" :class="['step-track', trackReady && 'ready']">
            <!-- In a rest, tap a step to switch to that exercise (as from the picker) -->
            <template v-if="phase==='break'">
              <button v-for="g in stepNodes" :key="'hit' + g.id" type="button" class="step-hit" :style="g.hit"
                :aria-label="g.name" :aria-current="g.current || null" @click="goToExercise(g.i)"></button>
            </template>
            <div v-for="l in stepLines" :key="l.i" :class="['step-line', l.done && 'done']" :style="l.style"></div>
            <div v-for="g in stepNodes" :key="g.id" :style="g.style"
              :class="['step-node', g.current ? 'step-node--current' : g.complete ? 'step-node--done' : g.started && 'step-node--started']">
              <span class="step-dots"><i v-for="(st, si) in g.sets" :key="si" :class="['step-set', st]"></i></span>
              <span class="step-tick" v-html="ICON_TICK"></span>
            </div>
          </div>
        </div>

        <!-- Exercise picker -->
        <transition name="picker">
          <div v-if="showExList" class="picker-panel" :style="{ maxHeight: 'calc(100svh - ' + (pickerTop + 24) + 'px)' }">
            <p class="label picker-label">Choose exercise</p>
            <TransitionGroup tag="div" name="picker-row">
              <button v-for="(g, i) in progressGroups" :key="g.id" :aria-current="g.current || null" @click="goToExercise(i)"
                :class="['picker-row', g.current ? 'current' : g.complete ? 'complete' : g.started && 'started']">
                <span class="picker-mark"><span v-if="g.complete" v-html="ICON_TICK"></span></span>
                <span class="picker-name">{{ g.name }}</span>
                <span class="picker-sets" aria-hidden="true"><i v-for="(st, si) in g.sets" :key="si" :class="st"></i></span>
              </button>
            </TransitionGroup>
          </div>
        </transition>
        </div>
        <transition name="fade">
          <div v-if="showExList" class="picker-backdrop" :style="{ top: pickerTop + 'px' }" @click="closePicker" @wheel.prevent @touchmove.prevent></div>
        </transition>

        <!-- The clock you're watching right now, with the session total under it -->
        <div class="hero-timer">
          <span class="label">{{ isWarmup ? 'Warm-up' : phase==='break' ? 'Rest' : 'Set' }}</span>
          <div class="hero-ring-wrap">
            <svg class="hero-ring" viewBox="0 0 196 196" aria-hidden="true">
              <circle class="ring-track" cx="98" cy="98" r="92"></circle>
              <circle class="ring-fill" cx="98" cy="98" r="92"
                :stroke-dasharray="ringCircumference" :stroke-dashoffset="ringOffset"></circle>
            </svg>
            <span class="hero-time">{{ fmtSecs(phaseSecs) }}</span>
          </div>
          <span class="hero-sub">Session {{ fmtSecs(sessionSecs) }}</span>
        </div>

        <!-- This exercise's sets, last time beside today. One row per planned
             set from the start, so nothing on the screen moves as sets get done -->
        <div class="set-table" role="table" aria-label="Sets">
          <div class="set-table-head" role="row">
            <span role="columnheader"></span>
            <span role="columnheader">Last time</span>
            <span role="columnheader">Today</span>
          </div>
          <div class="set-table-rows" ref="setRowsEl">
          <div v-for="r in setRows" :key="r.n" role="row"
            :class="['set-table-row', r.current && 'current', r.today && (r.today.skipped ? 'skipped' : 'done')]">
            <span class="set-table-num">{{ r.n }}</span>
            <span class="set-table-cell">
              <template v-if="r.last">{{ fmtLoad(r.last.reps, r.last.weight) }}<small>RPE {{ r.last.rpe }}</small></template>
              <span v-else class="set-table-none">–</span>
            </span>
            <span class="set-table-cell set-table-today">
              <span v-if="r.today && r.today.skipped" class="set-table-none">Skipped</span>
              <template v-else-if="r.today">{{ fmtLoad(r.today.reps, r.today.weight) }}<small>RPE {{ r.today.rpe }}</small></template>
            </span>
          </div>
          </div>
        </div>

        <!-- Sticky note area -->
        <div class="note-area">
          <p class="label mb-1">Note</p>
          <textarea :value="notes[curEx?.id]||''" @input="notes[curEx.id]=$event.target.value" placeholder="Add a note for this exercise…"></textarea>
        </div>

        <!-- MAIN exercise controls, pinned to the bottom like the setup footer -->
        <div class="footer-bar-spacer" v-footer-space></div>
        <div class="footer-bar">
          <div v-if="phase==='break'" class="flex gap-2">
            <button v-if="!extraSet" class="btn btn-outline" style="flex:1;" @click="onSkipSet">Skip set</button>
            <button class="btn btn-accent" style="flex:2;" @click="onReady">Ready</button>
          </div>
          <div v-else-if="phase==='in-set'" class="flex gap-2">
            <button v-if="extraSet" class="btn btn-outline" style="flex:1;" @click="cancelExtraSet">Cancel</button>
            <button v-else class="btn btn-outline" style="flex:1;" @click="onSkipSet">Skip set</button>
            <button class="btn btn-primary" style="flex:2;" @click="onDone">Done</button>
          </div>
        </div>
      </div>

    </template>

      <!-- End session overlay: outside the phase branches so it opens from any screen -->
      <div v-if="showEndOverlay" class="overlay-backdrop" @click.self="showEndOverlay=false">
        <div class="bottom-sheet">
          <template v-if="nothingLogged">
            <p style="font-size:20px; font-weight:700; text-align:center; margin-bottom:4px;">Nothing logged yet</p>
            <p class="text-sm text-secondary" style="text-align:center; margin-bottom:16px;">Skip this session, or do it later?</p>
            <button class="btn btn-accent mb-3" @click="leaveEmpty('later')">Do it later</button>
            <button class="btn btn-outline mb-3" @click="leaveEmpty('skip')">Skip session</button>
            <button class="btn btn-ghost"        @click="showEndOverlay=false">Keep going</button>
          </template>
          <template v-else>
            <p style="font-size:20px; font-weight:700; text-align:center; margin-bottom:16px;">End session?</p>
            <button class="btn btn-accent mb-3" @click="startEval">Yes, rate &amp; finish</button>
            <button class="btn btn-ghost"        @click="showEndOverlay=false">Keep going</button>
          </template>
        </div>
      </div>

  </div>
  `
};

// ── Session Root ──────────────────────────────────────────────────────────────
export const SessionView = {
  props: { program: Object, templates: Array, appState: Object },
  emits: ['session-done', 'go-setup', 'refresh'],
  components: { NoProgramView, PreSessionView, ActiveSessionView, CheckIn },
  setup(props, { emit }) {
    // An in-progress session always takes over the Session tab
    const active = ref(!!props.appState?.activeSessionLog);
    // Before-session check-in sits between "Let's do it" and the session clock
    const checking = ref(false);
    const preEval = ref(null);
    function onChecked(answers) { preEval.value = answers; checking.value = false; active.value = true; }

    const curTemplate = computed(() => {
      if (!props.templates?.length) return null;
      const idx = props.appState?.currentSessionIndex || 0;
      const tpl = props.templates[idx] || props.templates[0];
      // Attach session count so ActiveSession can advance the index correctly
      if (tpl) tpl._sessionCount = props.templates.length;
      return tpl;
    });

    // Augment appState with _totalSessions for use inside ActiveSession
    const augmentedAppState = computed(() => ({
      ...(props.appState || {}),
      _totalSessions: props.templates?.length || 1
    }));

    function onSkip() {
      const count = props.templates.length;
      let nextIdx = (props.appState.currentSessionIndex + 1) % count;
      let nextCycle = props.appState.currentCycleNumber;
      if (nextIdx === 0) nextCycle++;
      patchAppState({ currentSessionIndex: nextIdx, currentCycleNumber: nextCycle }).then(() => emit('refresh'));
    }

    function onSessionDone() { active.value = false; preEval.value = null; emit('session-done'); }
    // Ended with nothing logged: no log is kept either way
    function onLeave(how) {
      active.value = false; preEval.value = null;
      if (how === 'skip') onSkip(); else emit('refresh');
    }

    return { active, checking, preEval, onChecked, augmentedAppState, curTemplate, onSkip, onSessionDone, onLeave, BEFORE_QUESTIONS };
  },
  template: `
    <div style="flex:1; display:flex; flex-direction:column;">
      <NoProgramView  v-if="!program || !curTemplate" @go-setup="$emit('go-setup')" />
      <ActiveSessionView v-else-if="active" :tpl="curTemplate" :appState="augmentedAppState" :preEval="preEval" @session-done="onSessionDone" @leave="onLeave" />
      <CheckIn v-else-if="checking" :questions="BEFORE_QUESTIONS" finishLabel="Start session" @done="onChecked" />
      <PreSessionView    v-else :tpl="curTemplate" :appState="appState" @start="checking=true" @skip="onSkip" />
    </div>
  `
};

// Re-export patchAppState so session.js is self-contained when needed
export { patchAppState };
