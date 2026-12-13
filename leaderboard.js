// leaderboard.js — weekly leaderboard (menu: "Leaderboard").
//
// Opt-in only: the first visit shows a consent screen explaining exactly
// what becomes visible (display name, this week's total training minutes,
// workout count) and nothing is published until the user joins. After
// joining, stats auto-update after each workout until the user leaves,
// which deletes their published rows. Exercises, weights and notes are
// never shared.

import { getAllLogs } from './db.js';
import {
  isSyncConfigured, hasStoredSyncSession,
  weekStartDate, weeklyTrainingStats,
  getLeaderboard, publishLeaderboardRow, leaveLeaderboard,
  readLeaderboardJoined, weeklyChallenge,
} from './sync.js';
import { initials, avatarStyle } from './appearance.js';

const { ref, computed, onMounted } = Vue;

const NAME_KEY = 'gymus-music-name';

function rememberedName() {
  try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; }
}

function rememberName(name) {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* private mode etc. */ }
}

export const LeaderboardView = {
  emits: ['go-backup'],
  setup(props, { emit }) {
    const configured = isSyncConfigured();
    const loading = ref(true);
    const signedOut = ref(false);
    const joined = ref(false);
    const rows = ref([]);
    const userId = ref(null);
    const busy = ref(false);
    const error = ref('');
    const message = ref('');
    const confirmingLeave = ref(false);
    const displayName = ref(readLeaderboardJoined()?.displayName || rememberedName());
    const myStats = ref({ weekStart: weekStartDate(), minutes: 0, workouts: 0 });

    const weekLabel = computed(() => {
      const start = new Date(myStats.value.weekStart + 'T00:00:00');
      const end = new Date(start);
      end.setDate(end.getDate() + 6);
      const fmt = d => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      return `${fmt(start)} – ${fmt(end)}`;
    });

    const canJoin = computed(() => !busy.value && displayName.value.trim().length > 0);
    const challenge = computed(() => weeklyChallenge(rows.value));

    // Top three get a podium (2nd, 1st, 3rd); the rest list below it.
    const podium = computed(() => rows.value.length >= 3
      ? [rows.value[1], rows.value[0], rows.value[2]].map(row => ({
          row, place: rows.value.indexOf(row) + 1,
          height: [64, 92, 48][rows.value.indexOf(row)],
        }))
      : []);
    const restRows = computed(() => podium.value.length ? rows.value.slice(3) : rows.value);

    function formatMinutes(minutes) {
      const h = Math.floor(minutes / 60);
      const m = minutes % 60;
      if (!h) return `${m}m`;
      return m ? `${h}h ${m}m` : `${h}h`;
    }

    async function load() {
      loading.value = true;
      error.value = '';
      if (!configured || !hasStoredSyncSession()) {
        signedOut.value = true;
        loading.value = false;
        return;
      }
      try {
        myStats.value = weeklyTrainingStats(await getAllLogs());
        let board = await getLeaderboard(myStats.value.weekStart);
        userId.value = board.userId;
        const remembered = readLeaderboardJoined();
        joined.value = board.joined || remembered?.userId === board.userId;
        if (joined.value) {
          // Entering the board refreshes your own row with current stats.
          const name = remembered?.displayName || displayName.value;
          if (name) {
            await publishLeaderboardRow({ displayName: name, ...myStats.value });
            board = await getLeaderboard(myStats.value.weekStart);
          }
        }
        rows.value = board.rows;
        signedOut.value = false;
      } catch (err) {
        if (/sign in first/i.test(err.message || '')) signedOut.value = true;
        else error.value = err.message || 'Could not load the leaderboard.';
      } finally {
        loading.value = false;
      }
    }

    async function join() {
      busy.value = true;
      error.value = '';
      message.value = '';
      try {
        myStats.value = weeklyTrainingStats(await getAllLogs());
        await publishLeaderboardRow({
          displayName: displayName.value.trim(), ...myStats.value,
        });
        rememberName(displayName.value.trim());
        joined.value = true;
        message.value = 'You are on the board. Your weekly time updates automatically after each workout.';
        await load();
      } catch (err) {
        error.value = err.message || 'Could not join the leaderboard.';
      } finally {
        busy.value = false;
      }
    }

    async function leave() {
      busy.value = true;
      error.value = '';
      message.value = '';
      try {
        await leaveLeaderboard();
        joined.value = false;
        confirmingLeave.value = false;
        message.value = 'You left the leaderboard. Your name and time were removed.';
        await load();
      } catch (err) {
        error.value = err.message || 'Could not leave the leaderboard.';
      } finally {
        busy.value = false;
      }
    }

    onMounted(load);

    return {
      configured, loading, signedOut, joined, rows, userId, busy, error,
      message, confirmingLeave, displayName, myStats, weekLabel, canJoin,
      formatMinutes, load, join, leave, podium, restRows, initials, avatarStyle, challenge,
      goBackup: () => emit('go-backup'),
    };
  },
  template: `
    <div>
      <p class="section-title">Leaderboard</p>
      <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
        Most training time this week wins. Week: {{ weekLabel }} (Mon–Sun).
      </p>

      <p v-if="loading" class="text-sm text-secondary">Loading…</p>

      <div v-else-if="signedOut" class="card">
        <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
          {{ configured
            ? 'Sign in first, then you can join the leaderboard.'
            : 'The leaderboard needs the cloud account, which is not configured in this build.' }}
        </p>
        <button v-if="configured" class="btn btn-primary" @click="goBackup">Go to sign-in</button>
      </div>

      <div v-else-if="!joined" class="card">
        <p class="music-form-title">Before you join</p>
        <p class="text-sm text-secondary mb-4" style="line-height:1.55;">
          Joining is optional. If you join, <b>your name, your total training
          time this week and your number of workouts</b> become visible to
          everyone who uses this Gymus, and they update automatically after
          each workout until you leave. Your exercises, weights, notes and
          email are never shared. Friends with notifications on also get a
          short note when you finish a workout. You can leave at any time; leaving removes
          your name and time from the board.
        </p>
        <p class="text-sm mb-4" style="line-height:1.45;">
          Your time this week so far: <b>{{ formatMinutes(myStats.minutes) }}</b>
          in {{ myStats.workouts }} workout{{ myStats.workouts === 1 ? '' : 's' }}.
        </p>
        <input class="input mb-2" type="text" autocomplete="name" maxlength="40"
          placeholder="Your name on the board" v-model="displayName" :disabled="busy">
        <button class="btn btn-primary" :disabled="!canJoin" @click="join">
          {{ busy ? 'Joining…' : 'I understand — join leaderboard' }}
        </button>
      </div>

      <template v-else>
        <div v-if="rows.length" class="card mb-4">
          <p class="music-form-title">Weekly challenge 🎯</p>
          <p class="text-sm text-secondary mb-2" style="line-height:1.45;">
            Together: <b>{{ formatMinutes(challenge.minutes) }}</b> of
            <b>{{ formatMinutes(challenge.goal) }}</b>
            (3h each). {{ challenge.done ? 'Goal reached — strong week! 🎉' : challenge.percent + '% there.' }}
          </p>
          <div class="challenge-track">
            <div class="challenge-fill" :style="{ width: challenge.percent + '%' }"></div>
          </div>
        </div>
        <div v-if="!rows.length" class="card">
          <p class="text-sm text-secondary" style="line-height:1.45;">
            Nobody is on the board yet this week.
          </p>
        </div>
        <div v-if="podium.length" class="podium">
          <div v-for="p in podium" :key="p.row.user_id"
            :class="['podium-place', p.place === 1 ? 'podium-place--first' : '']">
            <span class="avatar avatar--lg" :style="avatarStyle(p.row.display_name)">{{ initials(p.row.display_name) }}</span>
            <span class="podium-name">{{ p.row.display_name }}{{ p.row.user_id === userId ? ' (you)' : '' }}</span>
            <span class="podium-time">{{ formatMinutes(p.row.minutes) }}</span>
            <div class="podium-bar" :style="{ height: p.height + 'px' }">{{ p.place }}</div>
          </div>
        </div>
        <div v-for="(row, i) in restRows" :key="row.user_id"
          :class="['card', 'board-row', !podium.length && i === 0 ? 'board-row--first' : '', row.user_id === userId ? 'board-row--own' : '']">
          <span :class="['board-rank', !podium.length && i === 0 ? 'board-rank--first' : '']">{{ (podium.length ? 3 : 0) + i + 1 }}</span>
          <span class="avatar" :style="avatarStyle(row.display_name)">{{ initials(row.display_name) }}</span>
          <span class="board-name">
            {{ row.display_name }}{{ row.user_id === userId ? ' (you)' : '' }}
            <small>{{ row.workouts }} workout{{ row.workouts === 1 ? '' : 's' }}</small>
          </span>
          <span class="board-time">{{ formatMinutes(row.minutes) }}</span>
        </div>

        <div class="flex gap-2 mt-6">
          <button class="btn btn-ghost" :disabled="busy" @click="load">Refresh</button>
          <button v-if="!confirmingLeave" class="btn btn-ghost" :disabled="busy"
            @click="confirmingLeave = true">Leave leaderboard</button>
          <template v-else>
            <button class="btn btn-danger" :disabled="busy" @click="leave">Confirm leave</button>
            <button class="btn btn-ghost" :disabled="busy" @click="confirmingLeave = false">Cancel</button>
          </template>
        </div>
        <p class="text-xs text-secondary mt-4" style="line-height:1.45;">
          Your weekly time updates automatically after each workout.
          Leaving removes your name and time from the board.
        </p>
      </template>

      <p v-if="message" class="text-sm mt-4" style="color:var(--accent); line-height:1.45;">{{ message }}</p>
      <p v-if="error" class="text-sm mt-4" style="color:var(--danger); line-height:1.45;">{{ error }}</p>
    </div>
  `,
};
