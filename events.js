// events.js — shared events with coming / not-coming voting (menu: "Events").

import {
  isSyncConfigured, hasStoredSyncSession,
  listEvents, createEvent, deleteEvent, setEventRsvp,
} from './sync.js';
import { initials, avatarStyle } from './appearance.js';

const { ref, computed, onMounted } = Vue;
const NAME_KEY = 'gymus-music-name';

export const EventsView = {
  emits: ['go-backup'],
  setup(props, { emit }) {
    const configured = isSyncConfigured();
    const loading = ref(true);
    const signedOut = ref(false);
    const busy = ref(false);
    const error = ref('');
    const events = ref([]);
    const rsvps = ref([]);
    const userId = ref(null);
    const isAdmin = ref(false);
    const confirmingDeleteId = ref(null);

    const displayName = ref((() => { try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; } })());
    const title = ref('');
    const place = ref('');
    const date = ref('');
    const time = ref('');

    const canCreate = computed(() => !busy.value
      && displayName.value.trim() && title.value.trim() && date.value && time.value);

    function votesFor(eventId, status) {
      return rsvps.value.filter(r => r.event_id === eventId && r.status === status);
    }
    function myVote(eventId) {
      return rsvps.value.find(r => r.event_id === eventId && r.user_id === userId.value)?.status || null;
    }
    function whenLabel(iso) {
      return new Date(iso).toLocaleString(undefined, {
        weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      });
    }

    async function load() {
      loading.value = true;
      error.value = '';
      if (!configured || !hasStoredSyncSession()) {
        signedOut.value = true; loading.value = false; return;
      }
      try {
        const result = await listEvents();
        events.value = result.events;
        rsvps.value = result.rsvps;
        userId.value = result.userId;
        isAdmin.value = result.isAdmin;
        signedOut.value = false;
      } catch (err) {
        if (/sign in first/i.test(err.message || '')) signedOut.value = true;
        else error.value = err.message || 'Could not load events.';
      } finally { loading.value = false; }
    }

    function rememberName() {
      try { localStorage.setItem(NAME_KEY, displayName.value.trim()); } catch { /* ignore */ }
    }

    async function create() {
      if (!canCreate.value) return;
      busy.value = true; error.value = '';
      try {
        rememberName();
        await createEvent({
          displayName: displayName.value,
          title: title.value,
          place: place.value,
          startsAt: new Date(`${date.value}T${time.value}`).toISOString(),
        });
        title.value = ''; place.value = ''; date.value = ''; time.value = '';
        await load();
      } catch (err) { error.value = err.message || 'Could not create the event.'; }
      finally { busy.value = false; }
    }

    async function vote(eventId, status) {
      if (!displayName.value.trim()) { error.value = 'Write your name first, then vote.'; return; }
      busy.value = true; error.value = '';
      try {
        rememberName();
        await setEventRsvp({ eventId, displayName: displayName.value, status });
        await load();
      } catch (err) { error.value = err.message || 'Could not save your vote.'; }
      finally { busy.value = false; }
    }

    async function remove(id) {
      if (confirmingDeleteId.value !== id) { confirmingDeleteId.value = id; return; }
      busy.value = true;
      try { await deleteEvent(id); confirmingDeleteId.value = null; await load(); }
      catch (err) { error.value = err.message || 'Could not delete the event.'; }
      finally { busy.value = false; }
    }

    onMounted(load);
    return {
      loading, signedOut, busy, error, events, userId, isAdmin, confirmingDeleteId,
      displayName, title, place, date, time, canCreate,
      votesFor, myVote, whenLabel, create, vote, remove, load,
      initials, avatarStyle, emit,
    };
  },
  template: `
    <div class="music-view">
      <p v-if="error" class="error-banner">{{ error }}</p>
      <div v-if="signedOut" class="card">
        <p>Events are for signed-in friends. Sign in under Backup &amp; restore.</p>
        <button class="btn btn-accent" @click="emit('go-backup')">Go to sign-in</button>
      </div>
      <template v-else>
        <div class="card">
          <p class="music-form-title">New event</p>
          <input class="input" maxlength="40" placeholder="Your name" v-model="displayName" :disabled="busy">
          <input class="input" maxlength="120" placeholder="Event name (e.g. Leg day together)" v-model="title" :disabled="busy">
          <input class="input" maxlength="120" placeholder="Place (e.g. Gym, Würzburg)" v-model="place" :disabled="busy">
          <div class="event-when">
            <input class="input" type="date" v-model="date" :disabled="busy">
            <input class="input" type="time" v-model="time" :disabled="busy">
          </div>
          <button class="btn btn-accent" :disabled="!canCreate" @click="create">Create event</button>
        </div>
        <p v-if="loading" class="muted">Loading…</p>
        <p v-else-if="!events.length" class="muted">No upcoming events. Create the first one.</p>
        <div v-for="event in events" :key="event.id" class="card event-card">
          <div class="music-post-head">
            <span class="avatar" :style="avatarStyle(event.creator_name)">{{ initials(event.creator_name) }}</span>
            <div>
              <p class="music-post-title">{{ event.title }}</p>
              <p class="muted">{{ whenLabel(event.starts_at) }}<span v-if="event.place"> · {{ event.place }}</span> · by {{ event.creator_name }}</p>
            </div>
            <button v-if="event.creator_id === userId || isAdmin" class="chat-delete"
              :class="{ 'chat-delete--confirm': confirmingDeleteId === event.id }"
              @click="remove(event.id)">{{ confirmingDeleteId === event.id ? 'Sure?' : 'Delete' }}</button>
          </div>
          <div class="event-vote-row">
            <button class="vote-btn vote-btn--coming" :class="{ 'vote-btn--selected': myVote(event.id) === 'coming' }"
              :disabled="busy" @click="vote(event.id, 'coming')">Geliyorum ({{ votesFor(event.id, 'coming').length }})</button>
            <button class="vote-btn vote-btn--not" :class="{ 'vote-btn--selected': myVote(event.id) === 'not_coming' }"
              :disabled="busy" @click="vote(event.id, 'not_coming')">Gelemiyorum ({{ votesFor(event.id, 'not_coming').length }})</button>
          </div>
          <p v-if="votesFor(event.id, 'coming').length" class="muted">Geliyor: {{ votesFor(event.id, 'coming').map(r => r.display_name).join(', ') }}</p>
          <p v-if="votesFor(event.id, 'not_coming').length" class="muted">Gelemiyor: {{ votesFor(event.id, 'not_coming').map(r => r.display_name).join(', ') }}</p>
        </div>
      </template>
    </div>
  `,
};
