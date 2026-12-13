// welcome.js — motivation trailer for invited friends.
//
// Shown once per device after sign-in (localStorage flag), replayable from
// Settings. Browsers block audio autoplay, so the trailer starts from a
// "Hazır mısın?" tap; the rotate-phone warning comes first. Music: the
// official 30-second Apple preview of Stan Christ — Trepidation, played
// twice with a fade-out. Backdrop: the official video, muted, preloaded
// behind the start screen so any pre-roll ad runs before the trailer.

const { ref, onMounted, onUnmounted } = Vue;

export const WELCOME_SEEN_KEY = 'gymus-welcome-v1';

export function welcomeSeen() {
  try { return localStorage.getItem(WELCOME_SEEN_KEY) === '1'; } catch { return true; }
}
export function markWelcomeSeen() {
  try { localStorage.setItem(WELCOME_SEEN_KEY, '1'); } catch { /* ignore */ }
}

const SONG_URL = 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/18/55/e4/1855e446-4fef-ef6d-1550-b1380eae3368/mzaf_13773117621680443736.plus.aac.p.m4a';
const VIDEO_ID = 'ZFspOYo8wWQ';
const DURATION = 45;

// [seconds from start, line]
const SCENES = [
  [0, 'Kimse seni kurtarmaya gelmeyecek.'],
  [4, 'Bugün de kaçarsan, hep kaçacaksın.'],
  [8, 'Bahanelerin seni zayıf yapıyor.'],
  [13, 'Ağrıdan korkan, aynadan kaçar.'],
  [18, 'Motivasyon yalan. Disiplin gerçek.'],
  [23, 'Ya acıyı şimdi çekersin…'],
  [27, '…ya da pişmanlığı ömür boyu.'],
  [32, 'Her set, eski haline bir darbe.'],
  [36, 'Ya kalkarsın, ya silinirsin.'],
  [39, '«Sevilmektense korkulmak daha güvenlidir.» — Machiavelli'],
  [43, 'GYMUS'],
];

export const WelcomeTrailer = {
  emits: ['done'],
  setup(props, { emit }) {
    const started = ref(false);
    const line = ref('');
    const final = ref(false);
    let timers = [];
    let audio = null;
    let fadeTimer = null;
    let player = null;

    function clearTimers() { timers.forEach(clearTimeout); timers = []; }
    function finish() {
      clearTimers();
      clearInterval(fadeTimer);
      if (audio) { audio.pause(); audio = null; }
      try { player?.destroy(); } catch { /* ignore */ }
      markWelcomeSeen();
      emit('done');
    }

    // Preload the muted video behind the start screen: if YouTube serves a
    // pre-roll ad, it plays (muted, hidden) while the rotate warning shows.
    onMounted(() => {
      const mount = () => {
        if (!window.YT?.Player) return;
        player = new window.YT.Player('welcome-video', {
          videoId: VIDEO_ID,
          playerVars: {
            autoplay: 1, mute: 1, controls: 0, modestbranding: 1,
            playsinline: 1, rel: 0, loop: 1, playlist: VIDEO_ID,
          },
          events: {
            onReady: e => {
              e.target.mute();
              try { e.target.setPlaybackQuality('hd1080'); } catch { /* ignore */ }
              e.target.playVideo();
            },
            onPlaybackQualityChange: e => {
              if (!['hd1080', 'hd720'].includes(e.data)) {
                try { player?.setPlaybackQuality('hd1080'); } catch { /* ignore */ }
              }
            },
          },
        });
      };
      if (window.YT?.Player) mount();
      else {
        const tag = document.createElement('script');
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
        const prev = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => { prev?.(); mount(); };
      }
    });

    async function start() {
      started.value = true;
      try { navigator.vibrate?.(30); } catch { /* ignore */ }
      try { player?.setPlaybackQuality('hd1080'); player?.seekTo(0, true); player?.playVideo(); } catch { /* ignore */ }
      try {
        audio = new Audio(SONG_URL);
        audio.volume = 1;
        audio.loop = true; // 30s preview fills the 45s trailer, then fades
        await audio.play();
      } catch { /* trailer still runs silent */ }
      for (const [at, text] of SCENES) {
        timers.push(setTimeout(() => {
          line.value = text;
          final.value = text === 'GYMUS';
          try { navigator.vibrate?.(final.value ? [40, 30, 80] : 12); } catch { /* ignore */ }
        }, at * 1000));
      }
      // Fade the song out over the last five seconds.
      timers.push(setTimeout(() => {
        fadeTimer = setInterval(() => {
          if (!audio) { clearInterval(fadeTimer); return; }
          audio.volume = Math.max(0, audio.volume - 0.04);
          if (audio.volume <= 0) clearInterval(fadeTimer);
        }, 200);
      }, (DURATION - 5) * 1000));
      timers.push(setTimeout(finish, DURATION * 1000));
    }

    onUnmounted(() => {
      clearTimers();
      clearInterval(fadeTimer);
      if (audio) audio.pause();
      try { player?.destroy(); } catch { /* ignore */ }
    });
    return { started, line, final, start, finish };
  },
  template: `
    <div :class="['welcome-overlay', started ? 'welcome-overlay--started' : '']">
      <div class="welcome-video-wrap"><div id="welcome-video"></div></div>
      <div class="welcome-shade"></div>
      <button class="welcome-skip" @click="finish">Geç</button>
      <template v-if="!started">
        <p class="welcome-logo">Gym<span>us</span></p>
        <p class="welcome-sub">Bu kapı herkese açılmaz.</p>
        <p class="welcome-rotate">📱 Telefonu yatay çevir, sesi aç.</p>
        <button class="btn btn-accent welcome-start" @click="start">Hazır mısın?</button>
      </template>
      <template v-else>
        <p :key="line" :class="['welcome-line', final ? 'welcome-line--final' : '']">{{ line }}</p>
        <p v-if="final" class="welcome-sub">Hoş geldin. Şimdi çalış.</p>
      </template>
    </div>
  `,
};
