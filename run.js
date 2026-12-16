// run.js — Run view (menu: "Run"): live GPS tracking on a map, a short
// replay animation when a run ends, and a private history.
//
// Privacy first, like the rest of Gymus: a run (route included) is personal
// data and stays in this phone's IndexedDB. Sharing is opt-in per run and
// publishes only a summary — display name, date, distance, duration, pace.
// The route and the start point never leave the phone, and a shared run can
// be unshared at any time, which deletes the summary from Supabase
// (table gymus_shared_runs, see supabase/runs.sql).
//
// The map is Leaflet + Esri's soft gray canvas basemap (light/dark pair
// following the app theme), loaded on first open so the rest of the app
// stays light. Attribution is Leaflet's own control, kept visible.
//
// Note on Apple Health: a web app cannot read HealthKit. Runs recorded on an
// iPhone/Watch can be brought in as a GPX file instead ("Import GPX").

import { addRun, getRuns, updateRun, deleteRun } from './db.js';
import { initials, avatarStyle } from './appearance.js';
import {
  isSyncConfigured, hasStoredSyncSession, getSyncSession,
  listSharedRuns, shareRunSummary, unshareRunSummary,
} from './sync.js';

const NAME_KEY = 'gymus-music-name';   // same remembered name as Music/Leaderboard
const shortDate = iso => new Date(iso).toLocaleString('en-GB', {
  weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

const { ref, computed, onMounted, onUnmounted, nextTick } = Vue;

const LEAFLET_CSS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css';
const LEAFLET_JS = 'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js';

let leafletPromise = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletPromise) {
    leafletPromise = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = LEAFLET_CSS;
      document.head.appendChild(css);
      const js = document.createElement('script');
      js.src = LEAFLET_JS;
      js.onload = () => resolve(window.L);
      js.onerror = () => { leafletPromise = null; reject(new Error('The map could not load. Check your connection.')); };
      document.head.appendChild(js);
    });
  }
  return leafletPromise;
}

const R = 6371000;
function distanceM(a, b) {
  const rad = d => d * Math.PI / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const routeDistance = points =>
  points.reduce((sum, p, i) => i ? sum + distanceM(points[i - 1], p) : sum, 0);

export const fmtDuration = s => {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`
           : `${m}:${String(sec).padStart(2, '0')}`;
};
export const fmtKm = m => (m / 1000).toFixed(2) + ' km';
export const fmtPace = (m, s) => m >= 50
  ? fmtDuration(s / (m / 1000)) + ' /km' : '—';

function parseGpx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  const pts = [...doc.querySelectorAll('trkpt, rtept')].map(el => ({
    lat: Number(el.getAttribute('lat')),
    lng: Number(el.getAttribute('lon')),
    t: Date.parse(el.querySelector('time')?.textContent || '') || null,
  })).filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lng));
  if (pts.length < 2) throw new Error('No route found in that GPX file.');
  const times = pts.map(p => p.t).filter(Boolean);
  return {
    points: pts,
    startedAt: times.length ? new Date(times[0]).toISOString() : new Date().toISOString(),
    durationS: times.length > 1 ? Math.round((times[times.length - 1] - times[0]) / 1000) : 0,
  };
}

export const RunView = {
  emits: ['go-backup'],
  setup() {
    const signedIn = ref(false);
    const myUserId = ref(null);
    const displayName = ref('');
    try { displayName.value = localStorage.getItem(NAME_KEY) || ''; } catch { /* ignore */ }
    const state = ref('idle');        // 'idle' | 'tracking' | 'paused'
    const error = ref('');
    const gpsNote = ref('');          // permission / signal messages
    const elapsed = ref(0);           // seconds
    const distance = ref(0);          // metres
    const history = ref([]);
    const shared = ref([]);           // summaries friends chose to share
    const selectedId = ref(null);
    const confirmingShareId = ref(null);
    const busy = ref(false);
    const replaying = ref(false);

    let map = null, tiles = null, labels = null, line = null, casing = null, marker = null, replayMarker = null;
    let themeObserver = null;
    let watchId = null, ticker = 0, replayTimer = 0;
    let points = [];
    let startedAt = null, accumulated = 0, segmentStart = 0;

    const pace = computed(() => fmtPace(distance.value, elapsed.value));
    const selected = computed(() => history.value.find(r => r.id === selectedId.value) || null);

    function accent() {
      return getComputedStyle(document.documentElement)
        .getPropertyValue('--accent-dark').trim() || '#5C7A54';
    }

    // Soft gray canvas basemap that follows the app theme (appearance.js
    // sets data-theme on <html>): Esri World Light/Dark Gray, base + labels.
    // (CARTO's basemaps were the first choice but now need an API key.)
    const tileUrls = () => {
      const tone = document.documentElement.dataset.theme === 'dark' ? 'Dark' : 'Light';
      const base = `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_${tone}_Gray_`;
      return [base + 'Base/MapServer/tile/{z}/{y}/{x}', base + 'Reference/MapServer/tile/{z}/{y}/{x}'];
    };

    async function initMap() {
      try {
        const L = await loadLeaflet();
        await nextTick();
        if (map) { map.invalidateSize(); return; }
        map = L.map('run-map', { zoomControl: false });
        const [baseUrl, labelUrl] = tileUrls();
        tiles = L.tileLayer(baseUrl, {
          maxZoom: 18, maxNativeZoom: 16,
          attribution: 'Tiles &copy; <a href="https://www.esri.com">Esri</a> &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors',
        }).addTo(map);
        labels = L.tileLayer(labelUrl, { maxZoom: 18, maxNativeZoom: 16 }).addTo(map);
        themeObserver = new MutationObserver(() => {
          const [b, l] = tileUrls();
          tiles?.setUrl(b); labels?.setUrl(l);
        });
        themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
        map.setView([51.1, 10.4], 6);
        // White casing under the route so it stays readable on the pale tiles
        casing = L.polyline([], { color: '#fff', weight: 9, opacity: 0.85, lineJoin: 'round', lineCap: 'round' }).addTo(map);
        line = L.polyline([], { color: accent(), weight: 5, lineJoin: 'round', lineCap: 'round' }).addTo(map);
      } catch (err) {
        error.value = err.message;
      }
    }

    function drawRoute(pts, fit = false) {
      if (!map || !window.L) return;
      const latlngs = pts.map(p => [p.lat, p.lng]);
      casing?.setLatLngs(latlngs);
      line.setLatLngs(latlngs);
      if (latlngs.length) {
        if (!marker) marker = L.circleMarker(latlngs[latlngs.length - 1],
          { radius: 7, color: '#fff', weight: 2, fillColor: accent(), fillOpacity: 1 }).addTo(map);
        else marker.setLatLng(latlngs[latlngs.length - 1]);
        if (fit) map.fitBounds(line.getBounds(), { padding: [24, 24] });
        else map.panTo(latlngs[latlngs.length - 1]);
      }
    }

    // Short replay: a dot travels the route in about six seconds
    function replay(pts) {
      if (!map || !window.L || pts.length < 2) return;
      clearInterval(replayTimer);
      drawRoute(pts, true);
      if (!replayMarker) replayMarker = L.circleMarker([pts[0].lat, pts[0].lng],
        { radius: 9, color: '#fff', weight: 3, fillColor: accent(), fillOpacity: 1 }).addTo(map);
      replaying.value = true;
      const started = Date.now(), total = 6000;
      replayTimer = setInterval(() => {
        const f = Math.min(1, (Date.now() - started) / total);
        const i = Math.min(pts.length - 1, Math.floor(f * pts.length));
        replayMarker.setLatLng([pts[i].lat, pts[i].lng]);
        if (f >= 1) { clearInterval(replayTimer); replaying.value = false; }
      }, 50);
    }

    function onPosition(pos) {
      gpsNote.value = '';
      const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, t: pos.timestamp };
      const last = points[points.length - 1];
      if (last && distanceM(last, p) < 3) return;          // GPS jitter while standing
      if (pos.coords.accuracy > 65 && points.length) return; // too vague to trust
      points.push(p);
      distance.value = routeDistance(points);
      drawRoute(points);
    }

    function onGpsError(err) {
      gpsNote.value = err.code === 1
        ? 'Location permission was denied, so the run cannot be tracked. Allow location for this site in your browser settings, then tap Start again — or import a GPX file below.'
        : 'No GPS signal yet. Step outside and give it a moment.';
    }

    function start() {
      error.value = '';
      if (!navigator.geolocation) {
        gpsNote.value = 'This browser has no location support, so live tracking is not possible here. You can still import a GPX file below.';
        return;
      }
      if (state.value === 'idle') {
        points = []; distance.value = 0; elapsed.value = 0; accumulated = 0;
        startedAt = new Date().toISOString();
        selectedId.value = null;
        drawRoute([]);
      }
      state.value = 'tracking';
      segmentStart = Date.now();
      watchId = navigator.geolocation.watchPosition(onPosition, onGpsError,
        { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    }

    function pause() {
      accumulated += (Date.now() - segmentStart) / 1000;
      elapsed.value = accumulated;
      state.value = 'paused';
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }

    async function finish() {
      if (state.value === 'tracking') pause();
      state.value = 'idle';
      if (points.length < 2 || distance.value < 20) {
        gpsNote.value = 'That was too short to save — no route was recorded.';
        points = []; distance.value = 0; elapsed.value = 0;
        return;
      }
      const run = {
        startedAt, durationS: Math.round(elapsed.value),
        distanceM: Math.round(distance.value), points, sharedId: null, source: 'gps',
      };
      run.id = await addRun(run);
      await loadHistory();
      selectedId.value = run.id;
      replay(run.points);
    }

    async function importGpx(event) {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      error.value = '';
      try {
        const parsed = parseGpx(await file.text());
        const run = {
          startedAt: parsed.startedAt, durationS: parsed.durationS,
          distanceM: Math.round(routeDistance(parsed.points)),
          points: parsed.points, sharedId: null, source: 'gpx',
        };
        run.id = await addRun(run);
        await loadHistory();
        selectedId.value = run.id;
        elapsed.value = run.durationS;
        distance.value = run.distanceM;
        replay(run.points);
      } catch (err) {
        error.value = err.message || 'That file could not be read.';
      }
    }

    function show(run) {
      selectedId.value = run.id;
      elapsed.value = run.durationS;
      distance.value = run.distanceM;
      replay(run.points);
    }

    async function remove(run) {
      if (run.sharedId) await unshare(run).catch(() => { });
      await deleteRun(run.id);
      if (selectedId.value === run.id) { selectedId.value = null; drawRoute([]); }
      await loadHistory();
    }

    // Sharing publishes a summary only — never the route (see header)
    async function share(run) {
      if (confirmingShareId.value !== run.id) { confirmingShareId.value = run.id; return; }
      busy.value = true; error.value = '';
      try {
        const name = displayName.value.trim();
        if (!name) { error.value = 'Add your name so friends know who ran.'; busy.value = false; return; }
        try { localStorage.setItem(NAME_KEY, name); } catch { /* ignore */ }
        const row = await shareRunSummary({
          displayName: name, startedAt: run.startedAt,
          distanceM: run.distanceM, durationS: run.durationS,
        });
        await updateRun(run.id, { sharedId: row.id });
        confirmingShareId.value = null;
        await Promise.all([loadHistory(), loadShared()]);
      } catch (err) {
        error.value = err.message || 'Something went wrong.';
      } finally { busy.value = false; }
    }

    async function unshare(run) {
      busy.value = true; error.value = '';
      try {
        await unshareRunSummary(run.sharedId);
        await updateRun(run.id, { sharedId: null });
        await Promise.all([loadHistory(), loadShared()]);
      } catch (err) {
        error.value = err.message || 'Something went wrong.';
      } finally { busy.value = false; }
    }

    async function loadHistory() { history.value = await getRuns(); }
    async function loadShared() {
      // Sharing needs the signed-in friends' space; without it runs simply
      // stay private on this phone and no error is shown.
      if (!isSyncConfigured() || !hasStoredSyncSession()) { signedIn.value = false; return; }
      try {
        const session = await getSyncSession();
        signedIn.value = Boolean(session);
        myUserId.value = session?.user?.id || null;
        if (signedIn.value) shared.value = await listSharedRuns();
      } catch { signedIn.value = false; }
    }

    onMounted(async () => {
      await initMap();
      await Promise.all([loadHistory(), loadShared()]);
      ticker = setInterval(() => {
        if (state.value === 'tracking')
          elapsed.value = accumulated + (Date.now() - segmentStart) / 1000;
      }, 500);
    });
    onUnmounted(() => {
      clearInterval(ticker);
      clearInterval(replayTimer);
      if (watchId !== null) navigator.geolocation?.clearWatch(watchId);
      themeObserver?.disconnect();
      map?.remove();
    });

    return {
      signedIn, myUserId, displayName, state, error, gpsNote, elapsed, distance, pace,
      history, shared, selected, selectedId, confirmingShareId, busy, replaying,
      start, pause, finish, importGpx, show, remove, share, unshare, replay,
      fmtDuration, fmtKm, fmtPace, shortDate, initials, avatarStyle,
    };
  },
  template: `
    <div>
      <p class="section-title">Run</p>
      <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
        Track a run with GPS. Your route stays on this phone — sharing a run
        is your choice, every time, and never includes the map.
      </p>

      <div id="run-map" class="run-map mb-4"></div>
      <p v-if="gpsNote" class="text-sm text-danger mb-4" style="line-height:1.45;">{{ gpsNote }}</p>
      <p v-if="error" class="text-sm text-danger mb-4">{{ error }}</p>

      <div class="run-stats mb-4">
        <div><span class="run-stat-value">{{ fmtDuration(elapsed) }}</span><span class="label">Time</span></div>
        <div><span class="run-stat-value">{{ fmtKm(distance) }}</span><span class="label">Distance</span></div>
        <div><span class="run-stat-value">{{ pace }}</span><span class="label">Pace</span></div>
      </div>

      <div class="flex gap-2 mb-4">
        <button v-if="state === 'idle'" class="btn btn-accent" @click="start">Start run</button>
        <template v-else>
          <button v-if="state === 'tracking'" class="btn btn-ghost" @click="pause">Pause</button>
          <button v-else class="btn btn-ghost" @click="start">Resume</button>
          <button class="btn btn-primary" @click="finish">Finish</button>
        </template>
      </div>
      <button v-if="selected && state === 'idle'" class="btn btn-outline mb-4"
              :disabled="replaying" @click="replay(selected.points)">
        {{ replaying ? 'Replaying…' : 'Replay route' }}
      </button>

      <label class="btn btn-ghost mb-4" style="cursor:pointer;">
        Import GPX
        <input type="file" accept=".gpx,application/gpx+xml" hidden @change="importGpx">
      </label>
      <p class="text-sm text-secondary mb-4" style="line-height:1.45;">
        Recorded with Apple Watch or another app? A web app cannot read Apple
        Health directly — export the run as GPX there and import it here.
      </p>

      <p class="section-title">Your runs</p>
      <p v-if="!history.length" class="text-sm text-secondary mb-4">No runs yet. Your first one will appear here, private by default.</p>
      <article v-for="run in history" :key="run.id" class="card social-card">
        <button class="run-row" @click="show(run)">
          <span>
            <span class="social-title">{{ fmtKm(run.distanceM) }} · {{ fmtDuration(run.durationS) }}</span>
            <span class="text-sm text-secondary" style="display:block;">
              {{ shortDate(run.startedAt, true) }} · {{ fmtPace(run.distanceM, run.durationS) }}
              <template v-if="run.sharedId"> · shared</template>
            </span>
          </span>
          <span class="text-sm text-accent">Map</span>
        </button>

        <div v-if="confirmingShareId === run.id" class="mt-3">
          <p class="text-sm text-secondary mb-3" style="line-height:1.5;">
            Friends will see <b>your name, the date, distance, time and pace</b> of
            this run. Your route, map and start point are <b>never</b> shared.
            You can unshare at any time, which deletes the summary.
          </p>
          <input class="input mb-3" maxlength="40" placeholder="Your name (friends will see this)" v-model="displayName">
          <div class="flex gap-2">
            <button class="btn btn-ghost" :disabled="busy" @click="confirmingShareId = null">Cancel</button>
            <button class="btn btn-accent" :disabled="busy" @click="share(run)">Share summary</button>
          </div>
        </div>
        <div v-else class="social-foot">
          <span class="text-xs text-muted">{{ run.sharedId ? 'Summary shared with friends' : 'Private — only on this phone' }}</span>
          <span class="social-actions">
            <button v-if="!run.sharedId && signedIn"
                    class="text-link text-sm" :disabled="busy" @click="share(run)">Share</button>
            <button v-if="run.sharedId" class="text-link text-link--quiet text-sm"
                    :disabled="busy" @click="unshare(run)">Unshare</button>
            <button class="text-link text-link--quiet text-sm" :disabled="busy" @click="remove(run)">Delete</button>
          </span>
        </div>
      </article>
      <div v-if="history.length && !signedIn" class="card mb-4">
        <p class="text-sm text-secondary mb-3">Runs are private on this phone. Sign in to share a run summary with friends and see theirs.</p>
        <button class="btn btn-outline" @click="$emit('go-backup')">Go to sign-in</button>
      </div>

      <template v-if="shared.length">
        <p class="section-title mt-6">Shared by friends</p>
        <article v-for="row in shared" :key="row.id" class="card social-card">
          <div class="social-head">
            <span class="avatar" :style="avatarStyle(row.displayName)">{{ initials(row.displayName) }}</span>
            <div style="flex:1; min-width:0;">
              <p class="social-title">{{ row.displayName }}<template v-if="row.userId === myUserId"> (you)</template></p>
              <p class="text-sm text-secondary">
                {{ shortDate(row.startedAt, true) }} · {{ fmtKm(row.distanceM) }} ·
                {{ fmtDuration(row.durationS) }} · {{ fmtPace(row.distanceM, row.durationS) }}
              </p>
            </div>
          </div>
        </article>
      </template>
    </div>
  `,
};
