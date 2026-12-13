// welcome.js — 30-second motivation trailer for invited friends.
//
// Shown once per device after sign-in (localStorage flag), replayable from
// Settings. Browsers block audio autoplay, so the trailer starts from a
// "Hazır mısın?" tap. Music: the official 30-second Apple preview of
// Stan Christ — Trepidation, streamed from Apple; no copy is hosted here.

const SONG_URL = 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/18/55/e4/1855e446-4fef-ef6d-1550-b1380eae3368/mzaf_13773117621680443736.plus.aac.p.m4a';
// Official video, muted as the backdrop; the song itself plays from Apple.
const VIDEO_EMBED = 'https://www.youtube-nocookie.com/embed/ZFspOYo8wWQ'
  + '?autoplay=1&mute=1&controls=0&modestbranding=1&playsinline=1&rel=0&loop=1&playlist=ZFspOYo8wWQ';

const { ref, onUnmounted } = Vue;

export const WELCOME_SEEN_KEY = 'gymus-welcome-v1';

export function welcomeSeen() {
  try { return localStorage.getItem(WELCOME_SEEN_KEY) === '1'; } catch { return true; }
}
export function markWelcomeSeen() {
  try { localStorage.setItem(WELCOME_SEEN_KEY, '1'); } catch { /* ignore */ }
}

// [seconds from start, line]
const SCENES = [
  [0, 'Burada bahane yok.'],
  [4, 'Yorgunluk bir his.'],
  [8, 'Vazgeçmek bir seçim.'],
  [13, 'Sen seçimi çoktan yaptın.'],
  [18, 'Her set. Her hafta.'],
  [23, 'Birlikte.'],
  [27, 'GYMUS'],
];
const DURATION = 30;

export const WelcomeTrailer = {
  emits: ['done'],
  setup(props, { emit }) {
    const started = ref(false);
    const line = ref('');
    const final = ref(false);
    let timers = [];
    let audio = null;

    function clearTimers() { timers.forEach(clearTimeout); timers = []; }
    function finish() {
      clearTimers();
      if (audio) { audio.pause(); audio = null; }
      markWelcomeSeen();
      emit('done');
    }

    async function start() {
      started.value = true;
      try { navigator.vibrate?.(30); } catch { /* ignore */ }
      try {
        audio = new Audio(SONG_URL);
        audio.volume = 1;
        await audio.play();
      } catch { /* trailer still runs silent */ }
      for (const [at, text] of SCENES) {
        timers.push(setTimeout(() => {
          line.value = text;
          final.value = text === 'GYMUS';
          try { navigator.vibrate?.(final.value ? [40, 30, 80] : 12); } catch { /* ignore */ }
        }, at * 1000));
      }
      timers.push(setTimeout(finish, DURATION * 1000));
    }

    onUnmounted(() => { clearTimers(); if (audio) audio.pause(); });
    return { started, line, final, start, finish, VIDEO_EMBED };
  },
  template: `
    <div class="welcome-overlay">
      <iframe v-if="started" class="welcome-video" :src="VIDEO_EMBED"
        title="" frameborder="0" allow="autoplay; encrypted-media" allowfullscreen></iframe>
      <div v-if="started" class="welcome-shade"></div>
      <button class="welcome-skip" @click="finish">Geç</button>
      <template v-if="!started">
        <p class="welcome-logo">Gym<span>us</span></p>
        <p class="welcome-sub">Bu kapı herkese açılmaz.</p>
        <button class="btn btn-accent welcome-start" @click="start">Hazır mısın?</button>
      </template>
      <template v-else>
        <p :key="line" :class="['welcome-line', final ? 'welcome-line--final' : '']">{{ line }}</p>
        <p v-if="final" class="welcome-sub">Hoş geldin. Şimdi çalış.</p>
      </template>
    </div>
  `,
};
