// setup.js — Programme views (menu: "Programme")

import {
  saveProgram, getTemplates, saveTemplate, deleteTemplate,
  deleteActiveProgram, getAppState, patchAppState, db,
  collectSnapshot, isValidSnapshot, applySnapshot
} from './db.js';
import { DrumPicker, vFooterSpace } from './components.js';
import { ExercisePicker } from './exercise-picker.js';
import {
  isSyncConfigured, hasStoredSyncSession, getSyncSession,
  signUpForSync, signInForSync, signOutOfSync, syncNow, readSyncMeta,
  getReadKeyStatus, createReadKey, revokeReadKey, createInviteCode, museConnectPrompt,
  listSharedPrograms, shareProgram, deleteSharedProgram, validateSharedProgram
} from './sync.js';

const { ref, computed, reactive, watch, onMounted } = Vue;

function genId() {
  return ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c =>
    (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
}

function blankExercise(name = '') {
  return { id: genId(), name, defaultSets: 3 };
}

// ── Backup: export / restore ─────────────────────────────────────────────────

const ICON_DOWNLOAD = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/></svg>`;
const ICON_RESTORE = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V9"/><path d="M7 14l5-5 5 5"/><path d="M5 4h14"/></svg>`;
const ICON_CHEVRON = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;

const ICON_INFO = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M12 11v5.5"/><circle cx="12" cy="7.6" r="0.6" fill="currentColor"/></svg>`;

const ICON_PLUS = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>`;
const ICON_X = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>`;

const ICON_GRIP = `<svg width="10" height="16" viewBox="0 0 10 16" fill="currentColor" aria-hidden="true" style="display:block"><circle cx="3" cy="3" r="1.5"/><circle cx="7" cy="3" r="1.5"/><circle cx="3" cy="8" r="1.5"/><circle cx="7" cy="8" r="1.5"/><circle cx="3" cy="13" r="1.5"/><circle cx="7" cy="13" r="1.5"/></svg>`;

const ICON_GRIP_LG = `<svg width="12" height="20" viewBox="0 0 12 20" fill="currentColor" aria-hidden="true" style="display:block"><circle cx="3" cy="4" r="2"/><circle cx="9" cy="4" r="2"/><circle cx="3" cy="10" r="2"/><circle cx="9" cy="10" r="2"/><circle cx="3" cy="16" r="2"/><circle cx="9" cy="16" r="2"/></svg>`;

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

// Restoring wipes the device, so the file is read and checked first and the
// user confirms with the numbers in front of them before anything is cleared.
const RestoreBackup = {
  props: { variant: { type: String, default: 'row' }, hasData: Boolean },
  setup(props) {
    const pending = ref(null);   // { name, data, logs, sessions }
    const error = ref('');
    const busy = ref(false);
    const showInfo = ref(false);
    async function pick(e) {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      error.value = '';
      try {
        const data = JSON.parse(await file.text());
        if (!isValidSnapshot(data)) throw new Error();
        pending.value = { name: file.name, data, logs: data.sessionLogs?.length || 0, sessions: data.sessionTemplates.length };
      } catch {
        error.value = "That file isn't a Gymus backup.";
      }
    }
    async function confirm() {
      busy.value = true;
      try {
        const { data } = pending.value;
        await applySnapshot(data);
        location.reload();
      } catch (err) {
        busy.value = false;
        pending.value = null;
        error.value = 'Restore failed: ' + err.message;
      }
    }
    return { pending, error, busy, showInfo, pick, confirm, plural, ICON_RESTORE, ICON_CHEVRON, ICON_INFO };
  },
  template: `
    <div>
      <div v-if="pending" class="card confirm-card">
        <p style="font-weight:700; margin-bottom:4px;">Restore this backup?</p>
        <p class="text-sm text-secondary" style="line-height:1.45; margin-bottom:14px;">
          {{ pending.name }} has {{ plural(pending.sessions, 'session template') }} and {{ plural(pending.logs, 'logged workout') }}.
          <template v-if="hasData"> Everything currently on this device will be replaced.</template>
        </p>
        <div class="flex gap-2">
          <button class="btn btn-sm btn-ghost" :disabled="busy" @click="pending=null">Cancel</button>
          <button :class="['btn btn-sm', hasData ? 'btn-danger' : 'btn-primary']" :disabled="busy" @click="confirm">{{ busy ? 'Restoring…' : (hasData ? 'Replace my data' : 'Restore') }}</button>
        </div>
      </div>

      <div v-else-if="variant==='link'">
        <div class="link-row">
          <label class="text-link">
            Have a backup? Restore it
            <input type="file" accept=".json,application/json" hidden @change="pick">
          </label>
          <button class="info-btn" :aria-expanded="showInfo" aria-label="What is a backup?" @click="showInfo=!showInfo">
            <span v-html="ICON_INFO"></span>
          </button>
        </div>
        <p v-if="showInfo" class="info-note">
          A backup is a file you saved from Gymus, for example on your old phone. Restoring it brings back your programme and workout history.
        </p>
      </div>

      <label v-else class="action-row">
        <span class="action-row-icon" v-html="ICON_RESTORE"></span>
        <span class="action-row-text">
          <span class="action-row-title">Restore from backup</span>
          <span class="action-row-sub">{{ hasData ? 'Replaces all data on this device' : 'Load a Gymus backup file' }}</span>
        </span>
        <span class="action-row-chev" v-html="ICON_CHEVRON"></span>
        <input type="file" accept=".json,application/json" hidden @change="pick">
      </label>

      <p v-if="error" class="text-sm mt-2" :style="{ color: 'var(--danger)', textAlign: variant==='link' ? 'center' : 'left' }">{{ error }}</p>
    </div>
  `
};

// ── Optional cloud sync (Supabase) ───────────────────────────────────────────
// Strictly opt-in: unconfigured builds show a note and never touch the
// network; configured builds only sync after the user signs in here.
const CloudSync = {
  setup() {
    const configured = isSyncConfigured();
    const userEmail = ref(null);
    const email = ref('');
    const password = ref('');
    const busy = ref(false);
    const message = ref('');
    const error = ref('');
    const conflict = ref(false);
    const lastSyncedAt = ref(readSyncMeta()?.syncedAt || null);
    const inviteCode = ref('');
    const hasReadKey = ref(false);
    const isAdmin = ref(false);
    const shownKey = ref('');
    const shownInvite = ref('');

    const lastSyncedLabel = computed(() => lastSyncedAt.value
      ? 'Last synced ' + new Date(lastSyncedAt.value).toLocaleString()
      : 'Not synced yet on this device');

    function applyResult(result) {
      conflict.value = result.status === 'conflict';
      if (result.syncedAt) lastSyncedAt.value = result.syncedAt;
      if (result.status === 'pushed') message.value = 'Synced. This device is now the cloud copy.';
      else if (result.status === 'in-sync') message.value = 'Already in sync.';
      else if (result.status === 'pulled') message.value = 'Cloud copy loaded.';
      else if (result.status === 'conflict') {
        error.value = 'Both this device and the cloud changed since the last sync. '
          + 'Nothing was overwritten — choose which copy to keep. '
          + 'Tip: save a backup file above first if you are unsure.';
      } else if (result.status === 'skipped-active-session') error.value = result.message;
      else if (result.status === 'error') error.value = result.message || 'Sync failed.';
      else if (result.status === 'signed-out') userEmail.value = null;
      // A pull replaced local data; reload like a restore does.
      if (result.applied) setTimeout(() => location.reload(), 600);
    }

    async function runSync(force = null) {
      busy.value = true;
      message.value = '';
      error.value = '';
      try {
        applyResult(await syncNow({ force }));
      } catch (err) {
        error.value = err.message || 'Sync failed.';
      } finally {
        busy.value = false;
      }
    }

    async function refreshAccountExtras() {
      try {
        const status = await getReadKeyStatus();
        hasReadKey.value = status.hasKey;
        isAdmin.value = status.isAdmin;
      } catch { /* extras are optional; sync errors surface elsewhere */ }
    }

    async function generateKey() {
      busy.value = true;
      message.value = '';
      error.value = '';
      try {
        shownKey.value = await createReadKey();
        hasReadKey.value = true;
        message.value = 'Copy this key now and give it to your Muse. It will not be shown again.';
      } catch (err) {
        error.value = err.message || 'Could not create the key.';
      } finally {
        busy.value = false;
      }
    }

    async function revokeKey() {
      busy.value = true;
      message.value = '';
      error.value = '';
      try {
        await revokeReadKey();
        hasReadKey.value = false;
        shownKey.value = '';
        message.value = 'Muse access revoked. The old key no longer works.';
      } catch (err) {
        error.value = err.message || 'Could not revoke the key.';
      } finally {
        busy.value = false;
      }
    }

    async function generateInvite() {
      busy.value = true;
      message.value = '';
      error.value = '';
      try {
        shownInvite.value = await createInviteCode();
        message.value = 'Invite code created. It works once and expires in 30 days.';
      } catch (err) {
        error.value = err.message || 'Could not create an invite code.';
      } finally {
        busy.value = false;
      }
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(text);
        message.value = 'Copied.';
      } catch {
        error.value = 'Copy failed — select the text and copy it manually.';
      }
    }

    async function signIn() {
      busy.value = true;
      message.value = '';
      error.value = '';
      try {
        const { user } = await signInForSync(email.value.trim(), password.value);
        userEmail.value = user?.email || email.value.trim();
        password.value = '';
        await refreshAccountExtras();
        await runSync();
      } catch (err) {
        error.value = err.message || 'Could not sign in.';
        busy.value = false;
      }
    }

    async function createAccount() {
      busy.value = true;
      message.value = '';
      error.value = '';
      try {
        const { user, needsConfirmation } = await signUpForSync(email.value.trim(), password.value, inviteCode.value);
        password.value = '';
        if (needsConfirmation) {
          message.value = 'Account created. Confirm it from the email we sent, then sign in here.';
          busy.value = false;
        } else {
          userEmail.value = user?.email || email.value.trim();
          inviteCode.value = '';
          await refreshAccountExtras();
          await runSync();
        }
      } catch (err) {
        error.value = err.message || 'Could not create the account.';
        busy.value = false;
      }
    }

    async function signOut() {
      busy.value = true;
      message.value = '';
      error.value = '';
      try {
        await signOutOfSync();
        userEmail.value = null;
        conflict.value = false;
        hasReadKey.value = false;
        isAdmin.value = false;
        shownKey.value = '';
        shownInvite.value = '';
        message.value = 'Signed out. Your data stays on this device.';
      } catch (err) {
        error.value = err.message || 'Could not sign out.';
      } finally {
        busy.value = false;
      }
    }

    onMounted(async () => {
      // Only load the Supabase client when a session already exists on this
      // device, so signed-out use stays fully offline.
      if (!configured || !hasStoredSyncSession()) return;
      try {
        const session = await getSyncSession();
        userEmail.value = session?.user?.email || null;
        if (userEmail.value) await refreshAccountExtras();
      } catch { /* stay signed-out looking; Sync now will surface errors */ }
    });

    return {
      configured, userEmail, email, password, busy, message, error, conflict,
      inviteCode, hasReadKey, isAdmin, shownKey, shownInvite,
      lastSyncedLabel, runSync, signIn, createAccount, signOut,
      generateKey, revokeKey, generateInvite, copyText, musePrompt: museConnectPrompt()
    };
  },
  template: `
    <div class="mt-6">
      <p class="section-title">Cloud sync</p>

      <p v-if="!configured" class="text-sm text-secondary" style="line-height:1.45;">
        Cloud sync is not configured in this build, so your data stays only on this device.
      </p>

      <template v-else-if="!userEmail">
        <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
          Optional. Sign in to keep a copy of your programme and workouts in the cloud
          and sync them between devices. Until you sign in, nothing leaves this device.
        </p>
        <input class="input mb-2" type="email" autocomplete="email" placeholder="Email" v-model="email" :disabled="busy">
        <input class="input mb-2" type="password" autocomplete="current-password" placeholder="Password" v-model="password" :disabled="busy">
        <input class="input mb-2" type="text" autocomplete="off" placeholder="Invite code (new accounts)" v-model="inviteCode" :disabled="busy">
        <div class="flex gap-2">
          <button class="btn btn-primary" :disabled="busy || !email || !password" @click="signIn">{{ busy ? 'Working…' : 'Sign in' }}</button>
          <button class="btn btn-ghost" :disabled="busy || !email || !password" @click="createAccount">Create account</button>
        </div>
      </template>

      <template v-else>
        <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
          Signed in as {{ userEmail }}.<br>{{ lastSyncedLabel }}.
        </p>

        <div v-if="conflict" class="card confirm-card mb-2">
          <p style="font-weight:700; margin-bottom:4px;">Which copy should win?</p>
          <p class="text-sm text-secondary" style="line-height:1.45; margin-bottom:14px;">
            Keeping one copy replaces the other. This cannot be undone.
          </p>
          <div class="flex gap-2">
            <button class="btn btn-sm btn-primary" :disabled="busy" @click="runSync('push')">Keep this device</button>
            <button class="btn btn-sm btn-danger" :disabled="busy" @click="runSync('pull')">Use cloud copy</button>
          </div>
        </div>
        <button v-else class="btn btn-primary mb-2" :disabled="busy" @click="runSync()">{{ busy ? 'Syncing…' : 'Sync now' }}</button>
        <button class="btn btn-ghost" :disabled="busy" @click="signOut">Sign out</button>

        <p class="section-title mt-6">Connect Muse</p>
        <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
          Give your Muse a read-only key so it can check your training and keep you
          accountable. It can read your workout summary, never change anything.
          {{ hasReadKey ? 'A key is active.' : 'No key yet.' }}
        </p>
        <div v-if="shownKey" class="flex gap-2 mb-2">
          <input class="input" type="text" readonly :value="shownKey" @focus="$event.target.select()">
          <button class="btn btn-ghost" @click="copyText(shownKey)">Copy</button>
        </div>
        <div class="flex gap-2">
          <button class="btn btn-primary" :disabled="busy" @click="generateKey">{{ hasReadKey ? 'Generate new key' : 'Generate key' }}</button>
          <button v-if="hasReadKey" class="btn btn-ghost" :disabled="busy" @click="revokeKey">Revoke</button>
        </div>
        <p class="text-sm text-secondary mt-4 mb-2" style="line-height:1.45;">
          Then copy this prompt and paste it to your Muse. It opens a new chat there
          and asks for your key through a secure card. The prompt itself contains no
          key and nothing secret — read it before you send it.
        </p>
        <textarea class="input mb-2" rows="9" readonly :value="musePrompt" @focus="$event.target.select()" style="resize:vertical; font-size:13px; line-height:1.45;"></textarea>
        <button class="btn btn-ghost" @click="copyText(musePrompt)">Copy prompt for Muse</button>

        <template v-if="isAdmin">
          <p class="section-title mt-6">Invite a friend</p>
          <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
            Create a single-use invite code so a friend can create an account on this deployment.
          </p>
          <div v-if="shownInvite" class="flex gap-2 mb-2">
            <input class="input" type="text" readonly :value="shownInvite" @focus="$event.target.select()">
            <button class="btn btn-ghost" @click="copyText(shownInvite)">Copy</button>
          </div>
          <button class="btn btn-ghost" :disabled="busy" @click="generateInvite">Create invite code</button>
        </template>
      </template>

      <p v-if="message" class="text-sm mt-2" style="color:var(--accent); line-height:1.45;">{{ message }}</p>
      <p v-if="error" class="text-sm mt-2" style="color:var(--danger); line-height:1.45;">{{ error }}</p>
    </div>
  `
};

export const ImportExportView = {
  props: { activeTemplateId: { type: Number, default: null } },
  components: { RestoreBackup, CloudSync },
  setup() {
    const counts = ref(null);
    const exported = ref(false);
    Promise.all([db.programs.count(), db.sessionLogs.count()]).then(([programs, logs]) => { counts.value = { programs, logs }; });
    const hasData = computed(() => !!counts.value && (counts.value.programs > 0 || counts.value.logs > 0));

    async function doExport() {
      const out = await collectSnapshot();
      const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `gymus-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      exported.value = true;
    }
    return { counts, hasData, exported, doExport, plural, ICON_DOWNLOAD, ICON_CHEVRON };
  },
  template: `
    <div v-if="counts">
      <p class="section-title">Backup</p>
      <p class="text-sm text-secondary mb-4" style="line-height:1.45;">Save a backup file to keep your data safe or move it to another phone.</p>

      <button v-if="hasData" class="action-row mb-2" @click="doExport">
        <span class="action-row-icon" v-html="ICON_DOWNLOAD"></span>
        <span class="action-row-text">
          <span class="action-row-title">{{ exported ? 'Backup saved' : 'Save backup' }}</span>
          <span class="action-row-sub">Programme and {{ plural(counts.logs, 'logged workout') }} as a JSON file</span>
        </span>
        <span class="action-row-chev" v-html="ICON_CHEVRON"></span>
      </button>

      <div v-if="activeTemplateId != null" class="card" style="border-color:var(--accent); background:var(--bg-card-alt); padding:14px 16px;">
        <p class="text-sm" style="font-weight:600; margin-bottom:2px;">Session in progress</p>
        <p class="text-xs text-secondary" style="line-height:1.45;">Restoring replaces all data, including the session you're doing now. Finish it first.</p>
      </div>
      <RestoreBackup v-else :has-data="hasData" />

      <CloudSync />
    </div>
  `
};


// ── Smooth drag-to-reorder ───────────────────────────────────────────────────
// The list is not reordered while dragging: the held item follows the finger
// and the items it passes slide out of the way. On release the item glides
// into its slot, then the array is reordered with animations off for a frame.
const SLIDE = 'transform 240ms cubic-bezier(.2, .8, .2, 1)';
function useDragSort(listRef, selector, commit) {
  const st = reactive({ from: -1, to: -1, offset: 0, settling: false, frozen: false });
  let startY = 0, rects = [], shift = 0;

  const point = e => (e.touches ? e.touches[0] : e).clientY;

  function start(e, idx) {
    if (st.settling) return;
    const els = [...listRef.value.querySelectorAll(selector)];
    rects = els.map(el => el.getBoundingClientRect());
    if (rects.length < 2) return;
    const gap = idx + 1 < rects.length ? rects[idx + 1].top - rects[idx].bottom : rects[idx].top - rects[idx - 1].bottom;
    shift = rects[idx].height + gap;
    startY = point(e);
    Object.assign(st, { from: idx, to: idx, offset: 0 });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end);
    document.addEventListener('touchcancel', end);
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', end);
  }

  function move(e) {
    if (st.from < 0) return;
    e.preventDefault();
    const r = rects[st.from];
    const min = rects[0].top - r.top, max = rects[rects.length - 1].bottom - r.bottom;
    st.offset = Math.min(max, Math.max(min, point(e) - startY));
    // Swap once the held item's leading edge crosses a neighbour's midline, so
    // items of different heights can always pass each other.
    const top = r.top + st.offset, bottom = r.bottom + st.offset;
    let to = st.from;
    for (let i = st.from + 1; i < rects.length; i++) if (bottom > rects[i].top + rects[i].height / 2) to = i;
    for (let i = st.from - 1; i >= 0; i--) if (top < rects[i].top + rects[i].height / 2) to = i;
    st.to = to;
  }

  function end() {
    document.removeEventListener('touchmove', move);
    document.removeEventListener('touchend', end);
    document.removeEventListener('touchcancel', end);
    document.removeEventListener('mousemove', move);
    document.removeEventListener('mouseup', end);
    if (st.from < 0) return;
    const { from, to } = st;
    const r = rects[from];
    st.settling = true;
    st.offset = to > from ? rects[to].bottom - r.bottom : to < from ? rects[to].top - r.top : 0;
    setTimeout(() => {
      st.frozen = true;
      if (to !== from) commit(from, to);
      Object.assign(st, { from: -1, to: -1, offset: 0, settling: false });
      requestAnimationFrame(() => requestAnimationFrame(() => { st.frozen = false; }));
    }, 240);
  }

  function style(i) {
    if (st.from < 0) return st.frozen ? { transition: 'none' } : {};
    if (i === st.from) {
      return { transform: `translateY(${st.offset}px)`, transition: st.settling ? SLIDE : 'none', position: 'relative', zIndex: 10, boxShadow: 'var(--shadow-lg)' };
    }
    let y = 0;
    if (st.from < i && i <= st.to) y = -shift;
    else if (st.to <= i && i < st.from) y = shift;
    return { transform: y ? `translateY(${y}px)` : '', transition: SLIDE };
  }

  return { start, style, state: st };
}

// ── Session editor step (one session at a time) ───────────────────────────────
const SessionEditor = {
  props: { session: Object, index: Number, total: Number, reviewing: Boolean },
  emits: ['next', 'prev', 'update'],
  components: { DrumPicker, ExercisePicker },
  directives: { footerSpace: vFooterSpace },
  setup(props, { emit }) {
    const editingIdx = ref(null);
    const picking = ref(false);
    const sessionName = ref(props.session.name || '');

    watch(() => props.session, (newSession) => {
      sessionName.value = newSession.name || '';
    });

    function updateName() {
      emit('update', { ...props.session, name: sessionName.value });
    }

    function addExercises(names) {
      const exercises = [...(props.session.exercises || []), ...names.map(n => blankExercise(n))];
      emit('update', { ...props.session, name: sessionName.value, exercises });
    }

    function removeExercise(idx) {
      const exercises = props.session.exercises.filter((_, i) => i !== idx);
      emit('update', { ...props.session, name: sessionName.value, exercises });
    }

    const unnamedEx = () => (props.session.exercises || []).some(ex => !ex.name?.trim());
    const listEl = ref(null);
    const exSort = useDragSort(listEl, '.ex-card', (from, to) => {
      const exercises = [...props.session.exercises];
      exercises.splice(to, 0, exercises.splice(from, 1)[0]);
      emit('update', { ...props.session, name: sessionName.value, exercises });
    });

    function canNext() { return sessionName.value.trim() && props.session.exercises?.length > 0 && !unnamedEx(); }

    // Says exactly what is still missing, so the disabled button never feels arbitrary.
    const missing = computed(() => {
      const noName = !sessionName.value.trim();
      const noEx = !(props.session.exercises?.length > 0);
      if (noName && noEx) return 'Name the session and add an exercise to continue';
      if (noName) return 'Name the session to continue';
      if (noEx) return 'Add an exercise to continue';
      if (unnamedEx()) return 'Name every exercise to continue';
      return '';
    });

    function next() {
      if (!canNext()) return;
      emit('update', { ...props.session, name: sessionName.value.trim() });
      emit('next');
    }

    return { editingIdx, picking, sessionName, addExercises, removeExercise, canNext, next, updateName, missing, listEl, exSort, ICON_PLUS, ICON_X, ICON_GRIP_LG };
  },
  template: `
    <div>
      <p class="step-caption">Session {{ index + 1 }} of {{ total }}</p>
      <div class="step-bars">
        <div v-for="i in total" :key="i" :class="['step-bar', i-1<index ? 'done' : '', i-1===index ? 'current' : '']"></div>
      </div>

      <label class="field-label" for="session-name">Session name</label>
      <input id="session-name" class="title-input mb-6" v-model="sessionName" @blur="updateName" placeholder="e.g. Legs" autocomplete="off" />

      <p class="field-label">Exercises</p>
      <p v-if="!session.exercises?.length" class="text-sm text-secondary mb-3" style="line-height:1.45;">
        List the exercises you do in this session. You'll log weights and reps while training.
      </p>

      <div ref="listEl">
      <div v-for="(ex, i) in session.exercises" :key="ex.id" class="card mb-2 ex-card"
        :style="exSort.style(i)">
        <div v-if="session.exercises.length > 1" class="drag-handle card-grip" aria-label="Drag to reorder exercise"
          @touchstart.prevent="exSort.start($event, i)" @mousedown.prevent="exSort.start($event, i)" v-html="ICON_GRIP_LG"></div>
        <div class="flex items-center mb-2">
          <input v-model="ex.name" placeholder="Exercise name" style="font-size:16px; font-weight:600; background:transparent; border:none; outline:none; color:var(--text-primary); padding:0; flex:1; min-width:0;" />
          <button class="icon-btn text-danger ex-card-x" aria-label="Remove exercise" @click="removeExercise(i)" v-html="ICON_X"></button>
        </div>
        <div class="flex gap-4">
          <div style="flex:1;">
            <span class="text-xs text-secondary" style="font-weight:600; letter-spacing:1px; text-transform:uppercase; display:block; text-align:center;">Sets</span>
            <DrumPicker v-model="ex.defaultSets" :small="true" :min="1" :max="20" />
          </div>
        </div>
      </div>
      </div>
      <button class="add-slot" @click="picking = true">
        <span v-html="ICON_PLUS"></span> Add exercise
      </button>
      <ExercisePicker v-if="picking" :existing="(session.exercises || []).map(e => e.name)"
        @add="addExercises" @close="picking = false" />

      <div class="footer-bar-spacer" v-footer-space></div>
      <div class="footer-bar">
        <p v-if="missing" class="footer-hint">{{ missing }}</p>
        <div class="flex gap-2">
          <button v-if="index > 0 && !reviewing" class="btn btn-outline" style="flex:1;" @click="$emit('prev')">Previous</button>
          <button class="btn btn-primary" style="flex:1;" :disabled="!canNext()" @click="next">
            {{ reviewing ? 'Back to review' : index === total - 1 ? 'Review' : 'Continue' }}
          </button>
        </div>
      </div>
    </div>
  `
};

// ── Configure Cycle View ──────────────────────────────────────────────────────
export const ConfigureCycleView = {
  props: { hasProgram: Boolean },
  components: { DrumPicker, SessionEditor, RestoreBackup },
  directives: { footerSpace: vFooterSpace },
  emits: ['saved'],
  setup(_, { emit }) {
    const step = ref('count');  // 'count' | 'sessions' | 'summary'
    const sessionCount = ref(3);
    const sessions = ref([]);
    const curIdx = ref(0);
    const saving = ref(false);

    function confirmCount() {
      sessions.value = Array.from({ length: sessionCount.value }, (_, i) => ({
        tempId: genId(), name: '', exercises: [], sessionIndex: i
      }));
      curIdx.value = 0;
      step.value = 'sessions';
    }

    function updateSession(updated) {
      sessions.value[curIdx.value] = { ...sessions.value[curIdx.value], ...updated };
    }

    // Editing one session from the review returns straight to the review.
    const reviewing = ref(false);
    function nextSession() {
      if (reviewing.value) { reviewing.value = false; step.value = 'summary'; return; }
      if (curIdx.value < sessionCount.value - 1) curIdx.value++;
      else step.value = 'summary';
    }
    function editSession(idx) {
      curIdx.value = idx;
      reviewing.value = true;
      step.value = 'sessions';
    }

    function prevSession() { if (curIdx.value > 0) curIdx.value--; }

    // ── Review management ─────────────────────────────────────────
    // Removing is one tap, so it can always be undone from the footer.
    const removed = ref(null);   // { kind, item, sIdx, eIdx, sessionId, label }
    let removedTimer = null;
    function remember(entry) {
      removed.value = entry;
      clearTimeout(removedTimer);
      removedTimer = setTimeout(() => { removed.value = null; }, 6000);
    }

    function reindex() {
      sessions.value.forEach((s, i) => { s.sessionIndex = i; });
      sessionCount.value = sessions.value.length;
    }

    function deleteSession(idx) {
      if (sessions.value.length <= 1) return;
      const [item] = sessions.value.splice(idx, 1);
      reindex();
      remember({ kind: 'session', item, sIdx: idx, label: item.name });
    }
    function deleteExercise(sIdx, eIdx) {
      const session = sessions.value[sIdx];
      const item = session.exercises[eIdx];
      const exercises = session.exercises.filter((_, i) => i !== eIdx);
      sessions.value[sIdx] = { ...session, exercises };
      remember({ kind: 'exercise', item, eIdx, sessionId: session.tempId, label: item.name });
    }

    function undoRemove() {
      const r = removed.value;
      if (!r) return;
      if (r.kind === 'session') {
        sessions.value.splice(Math.min(r.sIdx, sessions.value.length), 0, r.item);
        reindex();
      } else {
        const sIdx = sessions.value.findIndex(s => s.tempId === r.sessionId);
        if (sIdx !== -1) {
          const exercises = [...sessions.value[sIdx].exercises];
          exercises.splice(Math.min(r.eIdx, exercises.length), 0, r.item);
          sessions.value[sIdx] = { ...sessions.value[sIdx], exercises };
        }
      }
      removed.value = null;
      clearTimeout(removedTimer);
    }

    const saveMissing = computed(() => {
      const empty = sessions.value.find(s => !s.exercises?.length);
      return empty ? `Add an exercise to ${empty.name || 'every session'} or remove it` : '';
    });

    const reviewList = ref(null);
    const sessionSort = useDragSort(reviewList, '.review-card', (from, to) => {
      sessions.value.splice(to, 0, sessions.value.splice(from, 1)[0]);
      reindex();
    });

    // Save programme (iterates sessions array correctly)
    async function saveProg() {
      if (saveMissing.value) return;
      saving.value = true;
      try {
        const pid = await saveProgram('My Programme', sessionCount.value);
        for (let i = 0; i < sessions.value.length; i++) {
          const s = sessions.value[i];
          // JSON round-trip strips Vue reactive proxies — required for IndexedDB structured clone
          const exercises = JSON.parse(JSON.stringify(s.exercises || []));
          await saveTemplate({ programId: pid, sessionIndex: i, name: s.name, exercises });
        }
        emit('saved');
      } finally { saving.value = false; }
    }

    return { step, sessionCount, sessions, curIdx, confirmCount, updateSession, nextSession, prevSession, deleteSession, deleteExercise, reviewList, sessionSort, saveProg, saving, reviewing, editSession, removed, undoRemove, saveMissing, plural, ICON_GRIP, ICON_GRIP_LG, ICON_X };
  },
  template: `
    <div>
      <!-- STEP: Count -->
      <transition name="slide-up" mode="out-in">
        <div v-if="step === 'count'" key="count">
          <p class="section-title">Configure training cycle</p>
          <div class="card" style="padding:32px 24px;">
            <DrumPicker v-model="sessionCount" :min="1" :max="30" />
            <p style="text-align:center; margin-top:12px; font-size:14px; color:var(--text-secondary);">
              session{{ sessionCount !== 1 ? 's' : '' }} per cycle
            </p>
          </div>
          <button class="btn btn-primary mt-4" @click="confirmCount">Confirm →</button>
          <RestoreBackup v-if="!hasProgram" variant="link" class="mt-4" />
        </div>

        <!-- STEP: Sessions -->
        <div v-else-if="step === 'sessions'" key="sessions">
          <SessionEditor
            :session="sessions[curIdx]"
            :index="curIdx"
            :total="sessionCount"
            :reviewing="reviewing"
            @update="updateSession"
            @next="nextSession"
            @prev="prevSession"
          />
        </div>

        <!-- STEP: Summary -->
        <div v-else-if="step === 'summary'" key="summary">
          <p class="section-title">Review your cycle</p>
          <p class="text-sm text-secondary mb-4" style="line-height:1.45;">You'll train these sessions in this order, then start again. Drag to reorder; tap Edit to change exercises.</p>

          <div ref="reviewList">
          <div v-for="(s, sIdx) in sessions" :key="s.tempId" class="card review-card" :style="sessionSort.style(sIdx)">
            <div class="drag-handle review-grip" aria-label="Drag to reorder session"
              @touchstart.prevent="sessionSort.start($event, sIdx)"
              @mousedown.prevent="sessionSort.start($event, sIdx)" v-html="ICON_GRIP_LG"></div>
            <div class="review-row review-row--head">
              <span class="review-num">{{ sIdx + 1 }}</span>
              <p class="review-title">{{ s.name }}</p>
              <button class="review-edit" @click="editSession(sIdx)">Edit</button>
              <button v-if="sessions.length > 1" class="review-x" :aria-label="'Remove ' + s.name" @click="deleteSession(sIdx)" v-html="ICON_X"></button>
            </div>

            <div v-for="ex in s.exercises" :key="ex.id" class="review-row review-row--ex">
              <span class="review-ex">{{ ex.name }}</span>
              <span class="review-sets">{{ plural(ex.defaultSets, 'set') }}</span>
            </div>
            <p v-if="!s.exercises.length" class="review-empty">No exercises left. <button class="text-link" style="display:inline; padding:0;" @click="editSession(sIdx)">Add some</button></p>
          </div>
          </div>

          <div class="footer-bar-spacer" v-footer-space></div>
          <div class="footer-bar">
            <div v-if="removed" class="undo-bar">
              <span>Removed “{{ removed.label }}”</span>
              <button @click="undoRemove">Undo</button>
            </div>
            <p v-else-if="saveMissing" class="footer-hint">{{ saveMissing }}</p>
            <button class="btn btn-accent" :disabled="saving || !!saveMissing" @click="saveProg">
              {{ saving ? 'Saving…' : 'Save programme' }}
            </button>
          </div>
        </div>
      </transition>
    </div>
  `
};

// ── Edit Existing Programme ───────────────────────────────────────────────────
export const EditProgrammeView = {
  props: { program: Object, templates: Array, activeTemplateId: { type: Number, default: null } },
  emits: ['deleted', 'refresh'],
  components: { DrumPicker, ExercisePicker },
  setup(props, { emit }) {
    const confirmDelete = ref(false);
    const editingTpl = ref(null);

    async function doDelete() {
      await deleteActiveProgram();
      emit('deleted');
    }

    function startEditTpl(tpl) { editingTpl.value = JSON.parse(JSON.stringify(tpl)); confirmDeleteTpl.value = false; }

    // A new session goes to the end of the cycle
    function startNewTpl() {
      editingTpl.value = { programId: props.program.id, sessionIndex: props.templates.length, name: '', exercises: [] };
      confirmDeleteTpl.value = false;
    }

    // Sessions per cycle follows the number of sessions
    async function syncCount(n) { await db.programs.update(props.program.id, { sessionCount: n }); }

    // ── Renamed exercises with history: ask whether that history follows the new name
    const renameQueue = ref([]);     // [{ ex, from, to, logs }]
    const renameAsk = computed(() => renameQueue.value[0] || null);
    let renameChoices = [];

    async function saveTpl() {
      if (tplMissing.value) return;
      const t = editingTpl.value;
      const before = props.templates.find(x => x.id === t.id);
      const renamed = (before?.exercises || []).map(old => {
        const ex = t.exercises.find(e => e.id === old.id);
        return ex && ex.name.trim() !== old.name.trim() ? { ex, from: old.name.trim(), to: ex.name.trim() } : null;
      }).filter(Boolean);
      if (renamed.length) {
        const logs = await db.sessionLogs.toArray();
        for (const r of renamed) {
          r.logs = logs.filter(l => (l.exerciseLogs || []).some(el => el.exerciseId === r.ex.id && (el.sets || []).some(st => !st.skipped))).length;
        }
      }
      renameChoices = [];
      renameQueue.value = renamed.filter(r => r.logs);
      if (!renameQueue.value.length) await commitTpl();
    }
    async function answerRename(keep) {
      renameChoices.push({ ...renameQueue.value[0], keep });
      renameQueue.value = renameQueue.value.slice(1);
      if (!renameQueue.value.length) await commitTpl();
    }
    // Backdrop tap: go back to editing without saving
    function cancelRename() { renameQueue.value = []; renameChoices = []; }

    async function commitTpl() {
      const t = editingTpl.value;
      const logs = renameChoices.length ? await db.sessionLogs.toArray() : [];
      for (const c of renameChoices) {
        if (c.keep) {
          // Past logs take the new name, so History and Analytics read the same
          for (const l of logs) {
            let hit = false;
            for (const el of (l.exerciseLogs || [])) if (el.exerciseId === c.ex.id) { el.exerciseName = c.to; hit = true; }
            if (hit) await db.sessionLogs.put(l);
          }
        } else {
          // A new identity: the old logs stay under the old name as a separate exercise
          c.ex.id = genId();
        }
      }
      renameChoices = [];
      const isNew = !t.id;
      await saveTemplate(t);
      if (isNew) await syncCount(props.templates.length + 1);
      emit('refresh');
      editingTpl.value = null;
    }

    // ── Deleting a session: logged workouts keep their own copy of names and sets
    const confirmDeleteTpl = ref(false);
    async function deleteTpl() {
      const t = editingTpl.value;
      const idx = props.templates.findIndex(x => x.id === t.id);
      await deleteTemplate(t.id);
      const rest = props.templates.filter(x => x.id !== t.id);
      for (let i = 0; i < rest.length; i++) if (rest[i].sessionIndex !== i) await db.sessionTemplates.update(rest[i].id, { sessionIndex: i });
      await syncCount(rest.length);
      // Keep "what's next" pointing at the same session; if that was the one deleted,
      // the next one in the rotation is up (the first of the next cycle after the last)
      const st = await getAppState();
      let cur = st.currentSessionIndex || 0, cycle = st.currentCycleNumber || 1;
      if (idx < cur) cur--;
      else if (idx === cur && cur >= rest.length) { cur = 0; cycle++; }
      await patchAppState({ currentSessionIndex: cur, currentCycleNumber: cycle });
      confirmDeleteTpl.value = false;
      editingTpl.value = null;
      emit('refresh');
    }

    const picking = ref(false);
    function addExs(names) {
      editingTpl.value.exercises.push(...names.map(n => blankExercise(n)));
    }

    function removeEx(i) { editingTpl.value.exercises.splice(i, 1); }

    const tplMissing = computed(() => {
      const t = editingTpl.value;
      if (!t) return '';
      if (!t.name?.trim()) return 'Name the session to save';
      if (!t.exercises?.length) return 'Add an exercise to save';
      if (t.exercises.some(ex => !ex.name?.trim())) return 'Name every exercise to save';
      return '';
    });

    // ── Shared programmes: publish yours, import a friend's ────────────────
    const sharedRows = ref([]);
    const sharedUserId = ref(null);
    const shareBusy = ref(false);
    const shareError = ref('');
    const shareMessage = ref('');
    const confirmingImportId = ref(null);
    const canShare = computed(() => isSyncConfigured() && hasStoredSyncSession());

    async function loadShared() {
      if (!canShare.value) return;
      try {
        const result = await listSharedPrograms();
        sharedRows.value = result.rows;
        sharedUserId.value = result.userId;
      } catch { /* sharing is optional */ }
    }
    onMounted(loadShared);

    async function doShareProgram() {
      shareBusy.value = true; shareError.value = ''; shareMessage.value = '';
      try {
        const name = (() => { try { return localStorage.getItem('gymus-music-name') || ''; } catch { return ''; } })();
        await shareProgram({
          displayName: name || 'Someone',
          name: props.program.name,
          payload: { sessions: props.templates.map(t => ({
            name: t.name,
            exercises: (t.exercises || []).map(ex => ({ name: ex.name, defaultSets: ex.defaultSets })),
          })) },
        });
        shareMessage.value = 'Programme shared. Friends can import it from their Programme page.';
        await loadShared();
      } catch (err) {
        shareError.value = err.message || 'Could not share the programme.';
      } finally { shareBusy.value = false; }
    }

    async function doImportProgram(row) {
      const clean = validateSharedProgram(row.payload);
      if (!clean) { shareError.value = 'That shared programme looks broken.'; return; }
      shareBusy.value = true; shareError.value = ''; shareMessage.value = '';
      try {
        const pid = await saveProgram(row.name, clean.sessions.length);
        for (let i = 0; i < clean.sessions.length; i++) {
          await saveTemplate({
            programId: pid, sessionIndex: i, name: clean.sessions[i].name,
            exercises: clean.sessions[i].exercises.map(ex => ({
              id: genId(), name: ex.name, defaultSets: ex.defaultSets,
            })),
          });
        }
        confirmingImportId.value = null;
        shareMessage.value = `Imported "${row.name}". It is now your active programme; your logged workouts stay.`;
        emit('refresh');
      } catch (err) {
        shareError.value = err.message || 'Could not import the programme.';
      } finally { shareBusy.value = false; }
    }

    async function doDeleteShared(row) {
      shareBusy.value = true;
      try { await deleteSharedProgram(row.id); await loadShared(); }
      catch (err) { shareError.value = err.message || 'Could not remove it.'; }
      finally { shareBusy.value = false; }
    }

    return { confirmDelete, doDelete, editingTpl, startEditTpl, startNewTpl, saveTpl, picking, addExs, removeEx, tplMissing,
      renameAsk, answerRename, cancelRename, confirmDeleteTpl, deleteTpl, plural, ICON_PLUS, ICON_X,
      sharedRows, sharedUserId, shareBusy, shareError, shareMessage, confirmingImportId, canShare,
      doShareProgram, doImportProgram, doDeleteShared };
  },
  template: `
    <div>
      <div class="flex items-center justify-between mb-4">
        <div>
          <p class="section-title" style="margin-bottom:2px;">{{ program.name }}</p>
          <p class="text-sm text-secondary">{{ program.sessionCount }} sessions per cycle</p>
        </div>
        <button class="btn btn-sm btn-danger" style="width:auto;" :disabled="activeTemplateId != null" @click="confirmDelete=true">Delete</button>
      </div>

      <div v-if="activeTemplateId != null" class="card mb-4" style="border-color:var(--accent); background:var(--bg-card-alt); padding:14px 16px;">
        <p class="text-sm" style="font-weight:600; margin-bottom:2px;">Session in progress</p>
        <p class="text-xs text-secondary" style="line-height:1.45;">The session you're doing now can't be edited and the programme can't be deleted until you finish it. Other sessions can still be edited.</p>
      </div>

      <div v-if="confirmDelete" class="card mb-4" style="border-color:var(--danger); background:var(--danger-light);">
        <p class="text-sm mb-3" style="color:var(--danger); font-weight:600;">Delete this programme? This won't remove historical logs.</p>
        <div class="flex gap-2">
          <button class="btn btn-danger" style="flex:1;" @click="doDelete">Yes, delete</button>
          <button class="btn btn-ghost"  style="flex:1;" @click="confirmDelete=false">Cancel</button>
        </div>
      </div>

      <!-- Template list -->
      <div v-if="!editingTpl">
        <div v-for="tpl in templates" :key="tpl.id" class="card mb-3">
          <div class="flex items-center justify-between">
            <div>
              <p style="font-weight:700; font-size:16px;">{{ tpl.name }}</p>
              <p class="text-xs text-secondary mt-1">{{ plural(tpl.exercises?.length || 0, 'exercise') }}</p>
            </div>
            <span v-if="tpl.id === activeTemplateId" class="text-xs text-muted" style="font-weight:600;">In progress</span>
            <button v-else class="btn btn-sm btn-outline" style="width:auto;" @click="startEditTpl(tpl)">Edit</button>
          </div>
        </div>
        <button class="add-slot" @click="startNewTpl"><span v-html="ICON_PLUS"></span> Add session</button>

        <div v-if="canShare" class="card mt-6">
          <p class="music-form-title">Share with friends</p>
          <p class="text-sm text-secondary mb-3" style="line-height:1.45;">
            Publish this programme so friends can import it. Only session and
            exercise names are shared — never your logs or weights.
          </p>
          <button class="btn btn-outline" :disabled="shareBusy" @click="doShareProgram">
            {{ shareBusy ? '…' : 'Share this programme' }}
          </button>
          <div v-for="row in sharedRows" :key="row.id" class="flex items-center justify-between mt-4" style="gap:8px;">
            <span class="text-sm" style="line-height:1.4;">
              <b>{{ row.name }}</b><br>
              <span class="text-xs text-secondary">by {{ row.display_name }} · {{ row.payload?.sessions?.length || 0 }} sessions</span>
            </span>
            <span class="flex gap-2" style="flex-shrink:0;">
              <button v-if="confirmingImportId !== row.id" class="btn btn-sm btn-outline" style="width:auto;"
                :disabled="shareBusy || activeTemplateId != null" @click="confirmingImportId = row.id">Import</button>
              <template v-else>
                <button class="btn btn-sm btn-accent" style="width:auto;" :disabled="shareBusy"
                  @click="doImportProgram(row)">Replace mine</button>
                <button class="btn btn-sm btn-ghost" style="width:auto;" :disabled="shareBusy"
                  @click="confirmingImportId = null">Cancel</button>
              </template>
              <button v-if="row.user_id === sharedUserId" class="btn btn-sm btn-ghost" style="width:auto;"
                :disabled="shareBusy" @click="doDeleteShared(row)">Remove</button>
            </span>
          </div>
          <p v-if="shareMessage" class="text-sm mt-3" style="color:var(--accent); line-height:1.45;">{{ shareMessage }}</p>
          <p v-if="shareError" class="text-sm mt-3" style="color:var(--danger); line-height:1.45;">{{ shareError }}</p>
        </div>
      </div>

      <!-- Editing a template -->
      <div v-else>
        <div class="flex items-center justify-between mb-4" style="border-bottom: 2px solid var(--border); padding-bottom: 8px;">
          <input v-model="editingTpl.name" class="title-input" placeholder="Session name" style="border:none; padding:0; flex:1;" />
          <button class="icon-btn" aria-label="Close" @click="editingTpl=null" v-html="ICON_X"></button>
        </div>

        <div v-for="(ex, i) in editingTpl.exercises" :key="ex.id" class="card mb-2" style="padding:12px; border:1px solid var(--border);">
          <div class="flex items-center justify-between mb-2">
            <input v-model="ex.name" placeholder="Exercise name" style="font-size:16px; font-weight:600; background:transparent; border:none; outline:none; color:var(--text-primary); padding:0; flex:1;" />
            <button class="icon-btn text-danger" aria-label="Remove exercise" @click="removeEx(i)" v-html="ICON_X"></button>
          </div>
          <div class="flex gap-4">
            <div style="flex:1;">
              <span class="text-xs text-secondary" style="font-weight:600; letter-spacing:1px; text-transform:uppercase; display:block; text-align:center;">Sets</span>
              <DrumPicker v-model="ex.defaultSets" :small="true" :min="1" :max="20" />
            </div>
          </div>
        </div>
        <button class="add-slot" @click="picking = true"><span v-html="ICON_PLUS"></span> Add exercise</button>
        <ExercisePicker v-if="picking" :existing="editingTpl.exercises.map(e => e.name)"
          @add="addExs" @close="picking = false" />
        <p v-if="tplMissing" class="footer-hint mt-4" style="margin-bottom:0;">{{ tplMissing }}</p>
        <button class="btn btn-accent mt-3" :disabled="!!tplMissing" @click="saveTpl">{{ editingTpl.id ? 'Save changes' : 'Add session' }}</button>

        <!-- Rare and destructive: plain text, confirmed in place -->
        <template v-if="editingTpl.id && templates.length > 1">
          <button v-if="!confirmDeleteTpl" class="text-action text-danger mt-4" @click="confirmDeleteTpl=true">Delete this session</button>
          <div v-else class="card mt-4" style="border-color:var(--danger); background:var(--danger-light);">
            <p class="text-sm mb-3" style="color:var(--danger); font-weight:600;">Delete {{ editingTpl.name || 'this session' }}? Workouts you already logged stay in your history.</p>
            <div class="flex gap-2">
              <button class="btn btn-danger" style="flex:1;" @click="deleteTpl">Yes, delete</button>
              <button class="btn btn-ghost" style="flex:1;" @click="confirmDeleteTpl=false">Cancel</button>
            </div>
          </div>
        </template>
      </div>

      <!-- Renamed an exercise that has history: one question per exercise -->
      <div v-if="renameAsk" class="overlay-backdrop" @click.self="cancelRename">
        <div class="bottom-sheet">
          <p style="font-size:20px; font-weight:700; text-align:center; margin-bottom:6px;">{{ renameAsk.from }} → {{ renameAsk.to }}</p>
          <p class="text-sm text-secondary" style="text-align:center; line-height:1.45; margin-bottom:20px;">
            {{ renameAsk.from }} has {{ plural(renameAsk.logs, 'logged workout') }}. Should they count as {{ renameAsk.to }}?
          </p>
          <button class="btn btn-accent mb-3" @click="answerRename(true)">Yes, keep the history</button>
          <button class="btn btn-ghost" @click="answerRename(false)">No, start a new record</button>
        </div>
      </div>
    </div>
  `
};

// ── Setup Root ────────────────────────────────────────────────────────────────
export const SetupView = {
  props: { program: Object, templates: Array, activeTemplateId: { type: Number, default: null } },
  emits: ['saved', 'refresh'],
  components: { ConfigureCycleView, EditProgrammeView },
  setup(props, { emit }) {
    const tab = ref(props.program ? 'edit' : 'configure');
    // Creating or deleting a programme changes which tabs exist
    watch(() => !!props.program, has => { tab.value = has ? 'edit' : 'configure'; });
    // New programme created → tell App to reload data AND navigate to session
    function onSaved() { emit('saved'); }
    // Template edited / programme deleted → just reload data, stay on Setup
    function onDeleted() { tab.value = 'configure'; emit('refresh'); }
    function onRefresh() { emit('refresh'); }
    return { tab, onSaved, onDeleted, onRefresh };
  },
  template: `
    <div class="main-content">
      <!-- Backup lives in the menu: it is rare and about the whole device, not the programme -->
      <transition name="fade" mode="out-in">
        <ConfigureCycleView v-if="!program || tab==='configure'" key="cfg" :has-program="!!program" @saved="onSaved" />
        <EditProgrammeView  v-else-if="tab==='edit'" key="edit" :program="program" :templates="templates" :active-template-id="activeTemplateId" @deleted="onDeleted" @refresh="onRefresh" />
      </transition>
    </div>
  `
};
