// chat.js — shared chat room (menu: "Chat").
//
// One room for every signed-in, invite-only user on this deployment.
// Messages live in Supabase (supabase/chat.sql) and stream in live via
// Realtime; they never enter the local workout snapshot. The display name
// is the one remembered from the music board, so emails stay private.

import {
  isSyncConfigured, hasStoredSyncSession,
  listChatMessages, sendChatMessage, deleteChatMessage,
  subscribeChatMessages, markChatSeen, validateChatMessage,
  getPushState, enablePushNotifications, disablePushNotifications,
} from './sync.js';
import { initials, avatarStyle } from './appearance.js';

const { ref, computed, onMounted, onUnmounted, nextTick } = Vue;

const NAME_KEY = 'gymus-music-name';

function rememberedName() {
  try { return localStorage.getItem(NAME_KEY) || ''; } catch { return ''; }
}

function rememberName(name) {
  try { localStorage.setItem(NAME_KEY, name); } catch { /* private mode etc. */ }
}

export const ChatView = {
  emits: ['go-backup'],
  setup(props, { emit }) {
    const configured = isSyncConfigured();
    const loading = ref(true);
    const signedOut = ref(false);
    const messages = ref([]);
    const userId = ref(null);
    const isAdmin = ref(false);
    const busy = ref(false);
    const error = ref('');
    const confirmingDeleteId = ref(null);
    const displayName = ref(rememberedName());
    const needsName = ref(!displayName.value);
    const draft = ref('');
    const listEl = ref(null);
    let unsubscribe = null;

    const canSend = computed(() => !busy.value
      && displayName.value.trim().length > 0
      && draft.value.trim().length > 0);

    // Follow new messages only while the reader is near the bottom;
    // scrolling up to read history must not be yanked back down.
    let stickToBottom = true;
    function onListScroll() {
      const el = listEl.value;
      if (!el) return;
      stickToBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    }

    function scrollToBottom(force = false) {
      if (!force && !stickToBottom) return;
      nextTick(() => {
        const el = listEl.value;
        if (el) el.scrollTop = el.scrollHeight;
      });
    }

    function seenUpToLatest() {
      const latest = messages.value[messages.value.length - 1];
      if (latest) markChatSeen(latest.created_at);
    }

    function addMessage(message) {
      if (!message || messages.value.some(m => m.id === message.id)) return;
      messages.value = [...messages.value, message];
      seenUpToLatest();
      scrollToBottom(message.user_id === userId.value);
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
        const result = await listChatMessages();
        messages.value = result.messages;
        userId.value = result.userId;
        isAdmin.value = result.isAdmin;
        signedOut.value = false;
        seenUpToLatest();
        scrollToBottom(true);
        unsubscribe = await subscribeChatMessages(
          addMessage,
          id => { messages.value = messages.value.filter(m => m.id !== id); },
        );
      } catch (err) {
        if (/sign in first/i.test(err.message || '')) signedOut.value = true;
        else error.value = err.message || 'Could not load chat.';
      } finally {
        loading.value = false;
      }
    }

    async function send() {
      const { value, error: invalid } = validateChatMessage({
        displayName: displayName.value,
        body: draft.value,
      });
      if (invalid) { error.value = invalid; return; }
      busy.value = true;
      error.value = '';
      try {
        const message = await sendChatMessage(value);
        rememberName(value.display_name);
        draft.value = '';
        addMessage(message);
      } catch (err) {
        error.value = err.message || 'Could not send your message.';
      } finally {
        busy.value = false;
      }
    }

    function canDelete(message) {
      return isAdmin.value || message.user_id === userId.value;
    }

    async function remove(message) {
      busy.value = true;
      error.value = '';
      try {
        await deleteChatMessage(message.id);
        messages.value = messages.value.filter(m => m.id !== message.id);
        confirmingDeleteId.value = null;
      } catch (err) {
        error.value = err.message || 'Could not delete the message.';
      } finally {
        busy.value = false;
      }
    }

    function timeLabel(message) {
      const date = new Date(message.created_at);
      if (Number.isNaN(date.getTime())) return '';
      const today = new Date().toDateString() === date.toDateString();
      return today
        ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : date.toLocaleString([], {
          day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
        });
    }

    // Push notifications: opt-in per device, toggled right here in Chat.
    const pushState = ref('off');   // 'unsupported' | 'denied' | 'on' | 'off'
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
      } catch (err) {
        error.value = err.message || 'Could not change notifications.';
        await refreshPushState();
      } finally {
        pushBusy.value = false;
      }
    }

    onMounted(() => { load(); refreshPushState(); });
    onUnmounted(() => { unsubscribe?.(); });

    return {
      configured, loading, signedOut, messages, userId, busy, error,
      confirmingDeleteId, displayName, needsName, draft, canSend, listEl,
      send, canDelete, remove, timeLabel, onListScroll, initials, avatarStyle,
      pushState, pushBusy, togglePush,
      goBackup: () => emit('go-backup'),
    };
  },
  template: `
    <div class="chat-view">
      <p class="section-title">Chat</p>
      <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
        One room for everyone who uses this Gymus. Messages appear live.
      </p>

      <p v-if="loading" class="text-sm text-secondary">Loading chat…</p>

      <div v-else-if="signedOut" class="card">
        <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
          {{ configured
            ? 'Sign in first, then you can read and write in the chat.'
            : 'Chat needs the cloud account, which is not configured in this build.' }}
        </p>
        <button v-if="configured" class="btn btn-primary" @click="goBackup">Go to sign-in</button>
      </div>

      <template v-else>
        <input v-if="needsName" class="input mb-2" type="text" autocomplete="name"
          maxlength="40" placeholder="Your name" v-model="displayName" :disabled="busy">
        <p v-else class="text-xs text-secondary mb-4">You post as <b>{{ displayName }}</b> — friends see this name, not your email.</p>

        <div class="flex items-center justify-between gap-2 mb-4">
          <p class="text-xs text-secondary" style="line-height:1.4;">
            {{ pushState === 'on' ? 'Notifications on for this device.'
              : pushState === 'denied' ? 'Notifications are blocked in your phone settings.'
              : pushState === 'unsupported' ? 'Add Gymus to your home screen to get notifications.'
              : 'Get a phone notification when friends write here.' }}
          </p>
          <button v-if="pushState === 'on' || pushState === 'off'" type="button"
            class="push-switch" :class="{ 'push-switch--on': pushState === 'on' }"
            role="switch" :aria-checked="pushState === 'on'"
            aria-label="Chat notifications" :disabled="pushBusy" @click="togglePush">
            <span class="push-switch-knob"></span>
          </button>
        </div>

        <p v-if="!messages.length" class="text-sm text-secondary mb-4" style="line-height:1.45;">
          No messages yet. Say hello.
        </p>

        <div ref="listEl" class="chat-list" @scroll="onListScroll">
          <div v-for="message in messages" :key="message.id"
            :class="['chat-row', message.user_id === userId ? 'chat-row--own' : '']">
            <span v-if="message.user_id !== userId" class="avatar" :style="avatarStyle(message.display_name)">{{ initials(message.display_name) }}</span>
            <div :class="['chat-bubble', message.user_id === userId ? 'chat-bubble--own' : '']">
              <p v-if="message.user_id !== userId" class="chat-name">{{ message.display_name }}</p>
              <p class="chat-body">{{ message.body }}</p>
              <p class="chat-meta">
                {{ timeLabel(message) }}
                <button v-if="canDelete(message) && confirmingDeleteId !== message.id"
                  class="chat-delete" :disabled="busy"
                  @click="confirmingDeleteId = message.id">Delete</button>
                <template v-if="canDelete(message) && confirmingDeleteId === message.id">
                  <button class="chat-delete chat-delete--confirm" :disabled="busy"
                    @click="remove(message)">Confirm</button>
                  <button class="chat-delete" :disabled="busy"
                    @click="confirmingDeleteId = null">Cancel</button>
                </template>
              </p>
            </div>
          </div>
        </div>

        <div class="chat-composer">
          <input class="input chat-input" type="text" maxlength="500"
            placeholder="Message…" v-model="draft" :disabled="busy"
            @keyup.enter="canSend && send()">
          <button class="btn btn-primary chat-send" :disabled="!canSend" @click="send">
            {{ busy ? '…' : 'Send' }}
          </button>
        </div>
      </template>

      <p v-if="error" class="text-sm mt-4" style="color:var(--danger); line-height:1.45;">{{ error }}</p>
    </div>
  `,
};
