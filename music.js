// music.js — shared music board (menu: "Music").
//
// Signed-in, invite-only users recommend songs and leave a note for everyone
// on this deployment. Posts live in Supabase (supabase/music.sql), never in
// the local workout snapshot: this is the one deliberately social corner of
// an otherwise private app. Display names are typed by the poster, so email
// addresses are never shown to other users.

import {
  isSyncConfigured, hasStoredSyncSession,
  listMusicPosts, createMusicPost, deleteMusicPost, validateMusicPost,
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

export const MusicView = {
  emits: ['go-backup'],
  setup(props, { emit }) {
    const configured = isSyncConfigured();
    const loading = ref(true);
    const signedOut = ref(false);
    const posts = ref([]);
    const userId = ref(null);
    const isAdmin = ref(false);
    const busy = ref(false);
    const error = ref('');
    const message = ref('');
    const confirmingDeleteId = ref(null);

    const displayName = ref(rememberedName());
    const title = ref('');
    const artist = ref('');
    const link = ref('');
    const note = ref('');

    const canPost = computed(() => !busy.value
      && displayName.value.trim().length > 0
      && title.value.trim().length > 0);

    async function load() {
      loading.value = true;
      error.value = '';
      if (!configured || !hasStoredSyncSession()) {
        signedOut.value = true;
        loading.value = false;
        return;
      }
      try {
        const result = await listMusicPosts();
        posts.value = result.posts;
        userId.value = result.userId;
        isAdmin.value = result.isAdmin;
        signedOut.value = false;
      } catch (err) {
        if (/sign in first/i.test(err.message || '')) signedOut.value = true;
        else error.value = err.message || 'Could not load the music board.';
      } finally {
        loading.value = false;
      }
    }

    async function share() {
      const { value, error: invalid } = validateMusicPost({
        displayName: displayName.value,
        title: title.value,
        artist: artist.value,
        link: link.value,
        note: note.value,
      });
      if (invalid) { error.value = invalid; return; }
      busy.value = true;
      error.value = '';
      message.value = '';
      try {
        const post = await createMusicPost(value);
        posts.value = [post, ...posts.value];
        rememberName(value.display_name);
        title.value = '';
        artist.value = '';
        link.value = '';
        note.value = '';
        message.value = 'Shared with everyone on the board.';
      } catch (err) {
        error.value = err.message || 'Could not share your recommendation.';
      } finally {
        busy.value = false;
      }
    }

    function canDelete(post) {
      return isAdmin.value || post.user_id === userId.value;
    }

    async function remove(post) {
      busy.value = true;
      error.value = '';
      message.value = '';
      try {
        await deleteMusicPost(post.id);
        posts.value = posts.value.filter(p => p.id !== post.id);
        confirmingDeleteId.value = null;
        message.value = 'Recommendation deleted.';
      } catch (err) {
        error.value = err.message || 'Could not delete the recommendation.';
      } finally {
        busy.value = false;
      }
    }

    function dateLabel(post) {
      const date = new Date(post.created_at);
      if (Number.isNaN(date.getTime())) return '';
      return date.toLocaleString([], {
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
      });
    }

    onMounted(load);

    return {
      configured, loading, signedOut, posts, busy, error, message,
      confirmingDeleteId, displayName, title, artist, link, note, canPost,
      load, share, canDelete, remove, dateLabel, initials, avatarStyle,
      goBackup: () => emit('go-backup'),
    };
  },
  template: `
    <div>
      <p class="section-title">Music</p>
      <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
        Songs for training, recommended by everyone who uses this Gymus.
        Leave a track and a note — the whole board can see it.
      </p>

      <p v-if="loading" class="text-sm text-secondary">Loading the board…</p>

      <div v-else-if="signedOut" class="card">
        <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
          {{ configured
            ? 'Sign in first, then you can see the board and share your own recommendations.'
            : 'The music board needs the cloud account, which is not configured in this build.' }}
        </p>
        <button v-if="configured" class="btn btn-primary" @click="goBackup">Go to sign-in</button>
      </div>

      <template v-else>
        <div class="card music-form">
          <p class="music-form-title">Recommend a song</p>
          <input class="input mb-2" type="text" autocomplete="name" maxlength="40"
            placeholder="Your name" v-model="displayName" :disabled="busy">
          <input class="input mb-2" type="text" maxlength="120"
            placeholder="Song title *" v-model="title" :disabled="busy">
          <input class="input mb-2" type="text" maxlength="120"
            placeholder="Artist" v-model="artist" :disabled="busy">
          <input class="input mb-2" type="url" inputmode="url" maxlength="500"
            placeholder="Link (Spotify, YouTube…)" v-model="link" :disabled="busy">
          <textarea class="input mb-2" rows="3" maxlength="500"
            placeholder="Leave a note — why this song, when to play it…"
            v-model="note" :disabled="busy" style="resize:vertical; line-height:1.45;"></textarea>
          <button class="btn btn-primary" :disabled="!canPost" @click="share">
            {{ busy ? 'Sharing…' : 'Share recommendation' }}
          </button>
        </div>

        <div class="flex items-center justify-between mt-6 mb-2">
          <p class="section-title" style="margin-bottom:0;">Shared board</p>
          <button class="btn btn-ghost btn-sm music-refresh" :disabled="busy" @click="load">Refresh</button>
        </div>

        <p v-if="!posts.length" class="text-sm text-secondary" style="line-height:1.45;">
          Nothing here yet. Be the first to recommend a song.
        </p>

        <article v-for="post in posts" :key="post.id" class="card music-post">
          <div class="flex items-center justify-between gap-2">
            <p class="music-post-title">{{ post.title }}</p>
            <span class="music-note-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>
            </span>
          </div>
          <p v-if="post.artist" class="text-sm text-secondary">{{ post.artist }}</p>
          <p v-if="post.note" class="music-post-note">{{ post.note }}</p>
          <p class="text-xs text-secondary mt-2" style="display:flex; align-items:center; gap:8px;">
            <span class="avatar" style="width:26px; height:26px; font-size:11px;" :style="avatarStyle(post.display_name)">{{ initials(post.display_name) }}</span>
            <span>{{ post.display_name }} · {{ dateLabel(post) }}</span>
          </p>
          <div class="flex gap-2 mt-4">
            <a v-if="post.link" class="btn btn-ghost btn-sm music-link"
              :href="post.link" target="_blank" rel="noopener noreferrer">Open link ↗</a>
            <template v-if="canDelete(post)">
              <button v-if="confirmingDeleteId !== post.id" class="btn btn-ghost btn-sm music-link"
                :disabled="busy" @click="confirmingDeleteId = post.id">Delete</button>
              <template v-else>
                <button class="btn btn-danger btn-sm music-link" :disabled="busy" @click="remove(post)">Confirm delete</button>
                <button class="btn btn-ghost btn-sm music-link" :disabled="busy" @click="confirmingDeleteId = null">Cancel</button>
              </template>
            </template>
          </div>
        </article>
      </template>

      <p v-if="message" class="text-sm mt-4" style="color:var(--accent); line-height:1.45;">{{ message }}</p>
      <p v-if="error" class="text-sm mt-4" style="color:var(--danger); line-height:1.45;">{{ error }}</p>
    </div>
  `,
};
