// pomodoro.js — Pomodoro view (menu: "Pomodoro"): 25 min focus, 5 min break,
// a 20 min break after every fourth pomodoro. Daily goal: 12.
//
// Completed pomodoros are personal data, like workouts: they stay in this
// phone's IndexedDB (db.js) and never reach the server. The running timer's
// state is kept in localStorage so leaving the view (or closing the app)
// does not lose it; a phase that ended meanwhile is completed on return.

import { addPomodoro, pomodorosForDay, deletePomodoro } from './db.js';
import { schedulePomodoroPush, cancelPomodoroPush, enablePushNotifications, getPushState } from './sync.js';

const { ref, computed, onMounted, onUnmounted } = Vue;

const DURATIONS = { work: 25 * 60, break: 5 * 60, long: 20 * 60 };
const GOAL = 12;
const DEFAULT_SUBJECTS = [
  'Rechnerarchitektur', 'Security Engineering', 'Security Operations', 'IUG', 'GRC',
];
const STATE_KEY = 'gymus-pomodoro-state';
const SUBJECTS_KEY = 'gymus-pomodoro-subjects';

const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25, 0.5].forEach(offset => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 880;
      gain.gain.setValueAtTime(0.15, ctx.currentTime + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.2);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + offset);
      osc.stop(ctx.currentTime + offset + 0.22);
    });
  } catch { /* sound is a nicety, never an error */ }
  try { navigator.vibrate?.([200, 100, 200]); } catch { /* iOS has no vibrate */ }
}

async function notifyPhaseEnd(title, body) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.ready;
    if (reg?.showNotification) {
      await reg.showNotification(title, { body, tag: 'gymus-pomodoro', renotify: true, icon: 'icon-192.png' });
    } else {
      new Notification(title, { body, tag: 'gymus-pomodoro' });
    }
  } catch { /* notification is a nicety, never an error */ }
}

export const PomodoroView = {
  setup() {
    const phase = ref('work');            // 'work' | 'break' | 'long'
    const running = ref(false);
    const remaining = ref(DURATIONS.work); // seconds, shown on the ring
    const subject = ref(DEFAULT_SUBJECTS[0]);
    const subjects = ref([...DEFAULT_SUBJECTS]);
    const today = ref([]);                 // today's completed pomodoros
    const note = ref('');                  // e.g. the switch-subject reminder
    let endAt = 0;                         // epoch ms while running
    let ticker = 0;
    let completing = false;

    try {
      const saved = JSON.parse(localStorage.getItem(SUBJECTS_KEY) || '[]');
      for (const s of saved) if (s && !subjects.value.includes(s)) subjects.value.push(s);
    } catch { /* defaults are fine */ }

    const todayCount = computed(() => today.value.length);
    const goalPct = computed(() => Math.min(100, Math.round(todayCount.value / GOAL * 100)));
    const phaseLabel = computed(() =>
      phase.value === 'work' ? 'Focus' : phase.value === 'long' ? 'Long break' : 'Break');
    const clock = computed(() => {
      const s = Math.max(0, Math.ceil(remaining.value));
      return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    });
    // Ring: fraction of the current phase still left
    const ringPct = computed(() => Math.max(0, Math.min(100, remaining.value / DURATIONS[phase.value] * 100)));
    const bySubject = computed(() => {
      const counts = {};
      for (const p of today.value) counts[p.subject] = (counts[p.subject] || 0) + 1;
      return Object.entries(counts).sort((a, b) => b[1] - a[1]);
    });

    function persist() {
      try {
        localStorage.setItem(STATE_KEY, JSON.stringify({
          phase: phase.value, running: running.value,
          endAt: running.value ? endAt : 0,
          remaining: remaining.value, subject: subject.value,
        }));
      } catch { /* private mode */ }
    }

    async function loadToday() {
      today.value = await pomodorosForDay(dayKey());
    }

    async function completePhase() {
      if (completing) return;
      completing = true;
      running.value = false; // next phase starts only when the user taps Start
      beep();
      if (phase.value === 'work') {
        await addPomodoro({ day: dayKey(), subject: subject.value.trim() || 'Focus', completedAt: new Date().toISOString() });
        await loadToday();
        const n = todayCount.value;
        phase.value = n % 4 === 0 ? 'long' : 'break';
        note.value = n % 4 === 0
          ? `${n} done — long break. Time to switch subject after it.`
          : `${n} of ${GOAL} done. Short break.`;
        notifyPhaseEnd('Pomodoro done 🍅', `${n} of ${GOAL} today. Tap Start when you want your ${phase.value === 'long' ? 'long ' : ''}break.`);
      } else {
        phase.value = 'work';
        note.value = 'Break over — back to it.';
        notifyPhaseEnd('Break over 💪', 'Tap Start for the next pomodoro.');
      }
      remaining.value = DURATIONS[phase.value];
      endAt = 0;
      persist();
      completing = false;
    }

    function tick() {
      if (!running.value) return;
      remaining.value = (endAt - Date.now()) / 1000;
      if (remaining.value <= 0) completePhase();
    }

    function start() {
      try {
        if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
      } catch { /* ignore */ }
      const clean = subject.value.trim();
      if (clean && !subjects.value.includes(clean)) {
        subjects.value.push(clean);
        try {
          localStorage.setItem(SUBJECTS_KEY,
            JSON.stringify(subjects.value.filter(s => !DEFAULT_SUBJECTS.includes(s))));
        } catch { /* ignore */ }
      }
      running.value = true;
      endAt = Date.now() + remaining.value * 1000;
      note.value = '';
      persist();
      // Make sure this device can receive the server push at phase end,
      // then schedule it (works with the app closed / phone locked).
      (async () => {
        try {
          if (await getPushState() === 'off') await enablePushNotifications();
        } catch { /* not signed in or denied: local beep still works */ }
        schedulePomodoroPush({ phase: phase.value, endAt, subject: subject.value });
      })();
    }

    function pause() {
      remaining.value = Math.max(0, (endAt - Date.now()) / 1000);
      running.value = false;
      persist();
      cancelPomodoroPush();
    }

    async function undoLast() {
      const last = today.value[today.value.length - 1];
      if (!last) return;
      await deletePomodoro(last.id);
      await loadToday();
      note.value = 'Last pomodoro removed.';
    }

    function reset() {
      running.value = false;
      phase.value = 'work';
      remaining.value = DURATIONS.work;
      note.value = '';
      persist();
      cancelPomodoroPush();
    }

    onMounted(async () => {
      await loadToday();
      // Restore a timer that was running when the view (or app) closed
      try {
        const s = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
        if (s) {
          phase.value = DURATIONS[s.phase] ? s.phase : 'work';
          subject.value = s.subject || subject.value;
          if (s.running && s.endAt) {
            running.value = true;
            endAt = s.endAt;
            remaining.value = (endAt - Date.now()) / 1000;
            if (remaining.value <= 0) await completePhase();
          } else {
            remaining.value = Math.min(DURATIONS[phase.value], Math.max(1, s.remaining || DURATIONS[phase.value]));
          }
        }
      } catch { /* fresh start */ }
      ticker = setInterval(tick, 250);
    });
    onUnmounted(() => clearInterval(ticker));

    return {
      phase, running, subject, subjects, note, todayCount, goalPct,
      phaseLabel, clock, ringPct, bySubject, GOAL,
      start, pause, reset, undoLast,
    };
  },
  template: `
    <div>
      <p class="section-title">Pomodoro</p>
      <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
        25 minutes focus, 5 minutes break — a long 20 minute break after every
        fourth. Switch subject every four pomodoros.
      </p>

      <div class="card mb-4" style="text-align:center;">
        <p class="label">{{ phaseLabel }}</p>
        <div class="pomo-ring" :style="{ '--pct': ringPct }">
          <div class="pomo-ring-inner">
            <span class="pomo-clock">{{ clock }}</span>
            <span class="text-sm text-secondary">{{ todayCount }} / {{ GOAL }} today</span>
          </div>
        </div>
        <div class="pomo-dots" aria-hidden="true">
          <span v-for="i in GOAL" :key="i" :class="['pomo-dot', i <= todayCount && 'done', i % 4 === 0 && 'block-end']"></span>
        </div>
        <p v-if="note" class="text-sm text-accent mt-3">{{ note }}</p>
      </div>

      <label class="label" for="pomo-subject">Subject</label>
      <input id="pomo-subject" class="input mb-4" list="pomo-subjects" v-model="subject"
             :disabled="running && phase === 'work'" placeholder="What are you studying?"
             autocomplete="off">
      <datalist id="pomo-subjects">
        <option v-for="s in subjects" :key="s" :value="s"></option>
      </datalist>

      <div class="flex gap-2">
        <button class="btn btn-ghost" @click="reset">Reset</button>
        <button v-if="todayCount" class="btn btn-ghost" @click="undoLast">Undo last</button>
        <button v-if="!running" class="btn btn-accent" @click="start">Start</button>
        <button v-else class="btn btn-primary" @click="pause">Pause</button>
      </div>

      <div v-if="bySubject.length" class="card mt-4">
        <p class="card-title">Today · {{ goalPct }}% of your goal</p>
        <div v-for="[name, count] in bySubject" :key="name" class="pomo-row">
          <span>{{ name }}</span><span class="text-secondary">{{ count }} × 25 min</span>
        </div>
      </div>
      <p class="text-sm text-secondary mt-4" style="line-height:1.45;">
        Your pomodoros stay on this phone, like your workouts (they travel with your backup / cloud sync snapshot). Nothing is shared with friends.
      </p>
    </div>
  `,
};
