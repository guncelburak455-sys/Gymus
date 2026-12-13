// settings.js — Settings view (menu: "Settings").
//
// Appearance (theme + accent, per device), chat notifications (opt-in per
// device) and the training reminder (chosen days, always 08:00 local).

import {
  isSyncConfigured, hasStoredSyncSession,
  getPushState, enablePushNotifications, disablePushNotifications,
  getReminderPrefs, saveReminderPrefs,
} from './sync.js';
import { ACCENTS, readAppearance, applyAppearance, setAppearance } from './appearance.js';

const { ref, computed, onMounted } = Vue;
const DAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

export const SettingsView = {
  emits: ['go-backup', 'replay-welcome'],
  setup(props, { emit }) {
    const appearance = ref(applyAppearance(readAppearance()));
    function setTheme(theme) { appearance.value = setAppearance({ theme }); }
    function setAccent(accent) { appearance.value = setAppearance({ accent }); }

    const signedIn = computed(() => isSyncConfigured() && hasStoredSyncSession());
    const error = ref('');

    const pushState = ref('off');
    const pushBusy = ref(false);
    async function refreshPushState() {
      try { pushState.value = await getPushState(); }
      catch { pushState.value = 'unsupported'; }
    }
    async function togglePush() {
      pushBusy.value = true;
      error.value = '';
      try {
        pushState.value = pushState.value === 'on'
          ? await disablePushNotifications()
          : await enablePushNotifications();
        if (pushState.value === 'on') loadReminder();
      } catch (err) {
        error.value = err.message || 'Could not change notifications.';
        await refreshPushState();
      } finally {
        pushBusy.value = false;
      }
    }

    const reminder = ref(null);
    const reminderBusy = ref(false);
    async function loadReminder() {
      if (!signedIn.value) return;
      try { reminder.value = await getReminderPrefs(); }
      catch { reminder.value = null; }
    }
    async function persistReminder() {
      if (!reminder.value) return;
      reminderBusy.value = true;
      error.value = '';
      try { await saveReminderPrefs(reminder.value); }
      catch (err) { error.value = err.message || 'Could not save the reminder.'; }
      finally { reminderBusy.value = false; }
    }
    function toggleReminderDay(day) {
      if (!reminder.value) return;
      const days = reminder.value.days.includes(day)
        ? reminder.value.days.filter(d => d !== day)
        : [...reminder.value.days, day];
      if (!days.length) return;
      reminder.value = { ...reminder.value, days };
      persistReminder();
    }

    onMounted(() => { refreshPushState(); loadReminder(); });

    return {
      appearance, accents: ACCENTS, setTheme, setAccent,
      signedIn, error, pushState, pushBusy, togglePush,
      reminder, reminderBusy, DAY_LABELS, toggleReminderDay, persistReminder,
      goBackup: () => emit('go-backup'),
      replayWelcome: () => emit('replay-welcome'),
    };
  },
  template: `
    <div>
      <p class="section-title">Settings</p>

      <div class="card mb-4">
        <p class="music-form-title">Appearance</p>
        <div class="appearance-row">
          <div class="appearance-seg" role="group" aria-label="Theme">
            <button :class="{ active: appearance.theme==='system' }" @click="setTheme('system')">System</button>
            <button :class="{ active: appearance.theme==='light' }" @click="setTheme('light')">Light</button>
            <button :class="{ active: appearance.theme==='dark' }" @click="setTheme('dark')">Dark</button>
          </div>
        </div>
        <div class="appearance-row" role="group" aria-label="Accent colour">
          <button v-for="a in accents" :key="a.id"
            :class="['accent-dot', appearance.accent===a.id && 'active']"
            :style="{ background: a.swatch }" :aria-label="a.label" :title="a.label"
            @click="setAccent(a.id)"></button>
        </div>
      </div>

      <div class="card mb-4">
        <p class="music-form-title">Notifications</p>
        <p v-if="!signedIn" class="text-sm text-secondary" style="line-height:1.45;">
          Sign in first to turn on notifications.
          <button class="chat-delete" @click="goBackup">Go to sign-in</button>
        </p>
        <template v-else>
          <div class="flex items-center justify-between gap-2">
            <p class="text-sm text-secondary" style="line-height:1.45;">
              {{ pushState === 'on' ? 'Notifications on for this device — chat messages and finished workouts.'
                : pushState === 'denied' ? 'Notifications are blocked in your phone settings.'
                : pushState === 'unsupported' ? 'Add Gymus to your home screen to get notifications.'
                : 'Get a phone notification when friends write or finish a workout.' }}
            </p>
            <button v-if="pushState === 'on' || pushState === 'off'" type="button"
              class="push-switch" :class="{ 'push-switch--on': pushState === 'on' }"
              role="switch" :aria-checked="pushState === 'on'"
              aria-label="Notifications" :disabled="pushBusy" @click="togglePush">
              <span class="push-switch-knob"></span>
            </button>
          </div>

          <div v-if="pushState === 'on' && reminder" class="mt-4">
            <div class="flex items-center justify-between gap-2">
              <p class="text-sm text-secondary" style="line-height:1.45;">
                Training reminder at <b>08:00</b> on your training days.
              </p>
              <button type="button" class="push-switch"
                :class="{ 'push-switch--on': reminder.enabled }"
                role="switch" :aria-checked="reminder.enabled"
                aria-label="Training reminder" :disabled="reminderBusy"
                @click="reminder.enabled = !reminder.enabled; persistReminder()">
                <span class="push-switch-knob"></span>
              </button>
            </div>
            <div v-if="reminder.enabled" class="flex items-center gap-2 mt-3" style="flex-wrap:wrap;">
              <button v-for="(label, day) in DAY_LABELS" :key="day" type="button"
                class="day-chip" :class="{ 'day-chip--on': reminder.days.includes(day) }"
                :disabled="reminderBusy" @click="toggleReminderDay(day)">{{ label }}</button>
            </div>
          </div>
        </template>
      </div>

      <div class="card mb-4">
        <p class="music-form-title">Welcome trailer</p>
        <p class="text-sm text-secondary mb-3" style="line-height:1.45;">
          The 30-second motivation trailer new invitees see on first sign-in.
        </p>
        <button class="btn btn-outline" @click="replayWelcome">Watch again</button>
      </div>

      <p v-if="error" class="text-sm mt-4" style="color:var(--danger); line-height:1.45;">{{ error }}</p>
    </div>
  `,
};
