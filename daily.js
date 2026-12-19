// daily.js — one-day video greeting. Shows once per device on its date only.

const DAILY = {
  date: '2026-12-19', // Europe/Berlin
  embed: 'https://www.youtube-nocookie.com/embed/n7xmNemYEHA?autoplay=1&rel=0',
  key: 'gymus-daily-2026-12-19-n7xmNemYEHA',
};

export function dailyVideoDue() {
  try {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
    return today === DAILY.date && localStorage.getItem(DAILY.key) !== '1';
  } catch { return false; }
}

export const DailyVideo = {
  emits: ['done'],
  setup(props, { emit }) {
    try { localStorage.setItem(DAILY.key, '1'); } catch { /* ignore */ }
    return { embed: DAILY.embed, close: () => emit('done') };
  },
  template: `
    <div class="daily-overlay">
      <p class="daily-title">Bugünün videosu</p>
      <iframe class="daily-frame" :src="embed" title="Bugünün videosu"
        frameborder="0" scrolling="no" allowfullscreen
        allow="autoplay; encrypted-media; picture-in-picture"></iframe>
      <button class="daily-close" @click="close">Kapat</button>
    </div>
  `,
};
