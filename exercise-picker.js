// exercise-picker.js — pick exercises from the built-in library by muscle group or by name

import { EXERCISES } from './exercise-library.js';
import { BODY_FRONT, BODY_BACK } from './body-map.js';

const { ref, computed, watch, nextTick, onMounted, onUnmounted } = Vue;

// ── Muscle groups shown in the picker ────────────────────────────────────────
// `muscles` are the library's muscle keys that put an exercise in the group.
// Stretches and cardio get their own groups so they don't crowd the strength lists.
export const GROUPS = [
  { key: 'chest',      label: 'Chest',          muscles: ['chest'] },
  { key: 'back',       label: 'Back',           muscles: ['lats', 'midback', 'lowerback', 'traps'] },
  { key: 'shoulders',  label: 'Shoulders',      muscles: ['shoulders'] },
  { key: 'biceps',     label: 'Biceps',         muscles: ['biceps'] },
  { key: 'triceps',    label: 'Triceps',        muscles: ['triceps'] },
  { key: 'forearms',   label: 'Forearms',       muscles: ['forearms'] },
  { key: 'abs',        label: 'Abs',            muscles: ['abs'] },
  { key: 'quads',      label: 'Quads',          muscles: ['quads'] },
  { key: 'hamstrings', label: 'Hamstrings',     muscles: ['hamstrings'] },
  { key: 'glutes',     label: 'Glutes & hips',  muscles: ['glutes', 'abductors', 'adductors'] },
  { key: 'calves',     label: 'Calves',         muscles: ['calves'] },
  { key: 'neck',       label: 'Neck',           muscles: ['neck'] },
  { key: 'cardio',     label: 'Cardio',         category: 'c' },
  { key: 'stretch',    label: 'Stretching',     category: 't' },
];

const EQUIPMENT = {
  body: 'Bodyweight', barbell: 'Barbell', dumbbell: 'Dumbbell', cable: 'Cable', machine: 'Machine',
  kettlebell: 'Kettlebell', band: 'Band', medball: 'Medicine ball', ball: 'Exercise ball',
  foamroll: 'Foam roller', ezbar: 'EZ bar', other: ''
};

// Exercises a group lists: cardio and stretches by category, the rest by primary muscle.
function inGroup(ex, g) {
  if (g.category) return ex.c === g.category;
  if (ex.c === 'c' || ex.c === 't') return false;
  return ex.m.some(m => g.muscles.includes(m));
}

// The usual gym staples, listed first in their group and ranked a little higher in search
const POPULAR = [
  "Barbell Bench Press - Medium Grip", "Barbell Incline Bench Press - Medium Grip", "Dumbbell Bench Press", "Incline Dumbbell Press", "Dumbbell Flyes", "Butterfly", "Pushups", "Dips - Chest Version", "Machine Bench Press", "Cable Crossover", "Decline Barbell Bench Press",
  "Pullups", "Chin-Up", "Wide-Grip Lat Pulldown", "Bent Over Barbell Row", "One-Arm Dumbbell Row", "Seated Cable Rows", "T-Bar Row with Handle", "Barbell Deadlift", "Hyperextensions (Back Extensions)", "Barbell Shrug", "Face Pull",
  "Barbell Shoulder Press", "Dumbbell Shoulder Press", "Arnold Dumbbell Press", "Side Lateral Raise", "Front Dumbbell Raise", "Reverse Flyes", "Machine Shoulder (Military) Press", "Upright Barbell Row",
  "Barbell Curl", "Dumbbell Bicep Curl", "Hammer Curls", "EZ-Bar Curl", "Preacher Curl", "Concentration Curls", "Incline Dumbbell Curl",
  "Triceps Pushdown", "Triceps Pushdown - Rope Attachment", "EZ-Bar Skullcrusher", "Dips - Triceps Version", "Close-Grip Barbell Bench Press", "Cable Rope Overhead Triceps Extension", "Bench Dips",
  "Palms-Up Barbell Wrist Curl Over A Bench", "Palms-Down Wrist Curl Over A Bench", "Farmer's Walk",
  "Plank", "Crunches", "Hanging Leg Raise", "Cable Crunch", "Russian Twist", "Ab Roller", "Reverse Crunch",
  "Barbell Squat", "Barbell Full Squat", "Leg Press", "Leg Extensions", "Front Barbell Squat", "Hack Squat", "Goblet Squat", "Barbell Lunge", "Dumbbell Lunges", "Split Squat with Dumbbells",
  "Romanian Deadlift", "Lying Leg Curls", "Seated Leg Curl", "Stiff-Legged Dumbbell Deadlift", "Good Morning", "Glute Ham Raise",
  "Barbell Hip Thrust", "Barbell Glute Bridge", "Glute Kickback", "Thigh Abductor", "Thigh Adductor", "Pull Through",
  "Standing Calf Raises", "Seated Calf Raise", "Calf Press On The Leg Press Machine", "Donkey Calf Raises",
  "Jogging, Treadmill", "Elliptical Trainer", "Recumbent Bike", "Rowing, Stationary", "Stairmaster", "Rope Jumping",
];
const POP_RANK = new Map(POPULAR.map((n, i) => [n, i]));

const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// Precomputed once: normalised name, its words, equipment label
const LIB = EXERCISES.map((ex, i) => {
  const key = norm(ex.n);
  return { ...ex, i, key, words: key.split(' '), eq: EQUIPMENT[ex.e] || '', eqKey: norm(EQUIPMENT[ex.e] || ''),
    pop: POP_RANK.has(ex.n) ? POP_RANK.get(ex.n) : Infinity };
});

// Group order: staples first, then those with a drawing, then the rest alphabetically
const byPopularity = (a, b) => (a.pop - b.pop) || (!!b.img - !!a.img) || a.key.localeCompare(b.key);

// Every typed word must appear in the name (or the equipment); names that start
// with the query come first, then names with a word starting with it.
export function searchExercises(query, list = LIB) {
  const q = norm(query);
  if (!q) return [...list].sort(byPopularity);
  const tokens = q.split(' ');
  const scored = [];
  for (const ex of list) {
    let score = 0, ok = true;
    for (const t of tokens) {
      if (ex.words.some(w => w.startsWith(t))) score += 2;
      else if (ex.key.includes(t)) score += 1;
      else if (ex.eqKey.includes(t)) score += 0;
      else { ok = false; break; }
    }
    if (!ok) continue;
    if (ex.key.startsWith(q)) score += 10;
    if (ex.pop !== Infinity) score += 3;
    if (ex.img) score += 1;
    scored.push({ ex, score });
  }
  scored.sort((a, b) => b.score - a.score || a.ex.key.length - b.ex.key.length || a.ex.key.localeCompare(b.ex.key));
  return scored.map(s => s.ex);
}

// ── Body figure: front and back views with the worked muscles filled in ─────
// Anatomy outline from body-map.js (MIT). Primary muscles in the accent colour,
// secondary ones paler. Our muscle keys → the map's regions, per view.
const REGIONS = {
  front: {
    chest: ['chest'], shoulders: ['deltoids'], biceps: ['biceps'], triceps: ['triceps'], forearms: ['forearm'],
    abs: ['abs', 'obliques'], quads: ['quadriceps'], adductors: ['adductors'], calves: ['calves', 'tibialis'],
    neck: ['neck'], traps: ['trapezius'],
  },
  back: {
    lats: ['upper-back'], midback: ['upper-back'], lowerback: ['lower-back'], traps: ['trapezius'], shoulders: ['deltoids'],
    triceps: ['triceps'], forearms: ['forearm'], glutes: ['gluteal'], abductors: ['gluteal'], hamstrings: ['hamstring'],
    calves: ['calves'], adductors: ['adductors'], neck: ['neck'],
  }
};
const SKIN = new Set(['head', 'hair', 'hands', 'feet', 'ankles', 'knees']);

function bodyParts(list, view, primary, secondary) {
  const p = new Set(primary.flatMap(m => REGIONS[view][m] || []));
  const s = new Set(secondary.flatMap(m => REGIONS[view][m] || []));
  return list.flatMap(part => part.d.map(d => ({
    d, cls: p.has(part.slug) ? 'bf-p' : s.has(part.slug) ? 'bf-s' : SKIN.has(part.slug) ? 'bf-skin' : 'bf-base'
  })));
}

export const BodyFigure = {
  props: { primary: { type: Array, default: () => [] }, secondary: { type: Array, default: () => [] } },
  setup(props) {
    const front = computed(() => bodyParts(BODY_FRONT, 'front', props.primary, props.secondary));
    const back = computed(() => bodyParts(BODY_BACK, 'back', props.primary, props.secondary));
    return { front, back };
  },
  template: `
    <span class="body-fig">
      <svg viewBox="0 0 724 1448" aria-hidden="true"><path v-for="(p, i) in front" :key="i" :d="p.d" :class="p.cls" /></svg>
      <svg viewBox="724 0 724 1448" aria-hidden="true"><path v-for="(p, i) in back" :key="i" :d="p.d" :class="p.cls" /></svg>
    </span>
  `
};

// ── Exercise drawing: start and end position, fading from one to the other ──
// Drawings by Everkinetic (CC BY-SA 4.0). The image is used as a mask so the
// lines take the theme's text colour in light and dark mode alike.
export const ExerciseImage = {
  props: { slug: String },
  template: `
    <span class="ex-img" aria-hidden="true">
      <span class="ex-img-f" :style="{ '--src': 'url(img/exercises/' + slug + '-1.webp)' }"></span>
      <span class="ex-img-f ex-img-2" :style="{ '--src': 'url(img/exercises/' + slug + '-2.webp)' }"></span>
    </span>
  `
};

const ICON_SEARCH = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>`;
const ICON_BACK = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>`;
const ICON_X = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6L6 18"/></svg>`;
const ICON_GRID = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>`;
const ICON_LIST = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 6h11"/><path d="M9 12h11"/><path d="M9 18h11"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/></svg>`;
const ICON_CHECK = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
const ICON_PLUS = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14"/><path d="M5 12h14"/></svg>`;

const PAGE = 60; // tiles rendered at once; more appear as the list scrolls

// ── The picker sheet ────────────────────────────────────────────────────────
// Emits `add` with an array of names, in the order they were tapped.
export const ExercisePicker = {
  props: { existing: { type: Array, default: () => [] } },
  emits: ['add', 'close'],
  components: { BodyFigure, ExerciseImage },
  setup(props, { emit }) {
    const query = ref('');
    const group = ref(null);
    const picked = ref([]);           // names, in tap order
    const layout = ref(localStorage.getItem('gymus.pickerLayout') || 'grid');
    const shown = ref(PAGE);
    const listEl = ref(null);
    const searchEl = ref(null);

    watch(layout, v => localStorage.setItem('gymus.pickerLayout', v));

    const groupCards = computed(() => GROUPS.map(g => {
      const primary = g.muscles || [];
      const secondary = g.key === 'stretch' ? ['chest', 'shoulders', 'abs', 'quads', 'hamstrings', 'calves', 'lowerback']
        : g.key === 'cardio' ? ['quads', 'hamstrings', 'calves', 'glutes'] : [];
      return { ...g, count: LIB.filter(ex => inGroup(ex, g)).length, primary, secondary };
    }));

    const results = computed(() => {
      const base = group.value ? LIB.filter(ex => inGroup(ex, group.value)) : LIB;
      return searchExercises(query.value, base);
    });
    const visible = computed(() => results.value.slice(0, shown.value));
    // Search box empty and no group open: show the groups
    const showGroups = computed(() => !group.value && !norm(query.value));

    watch([query, group], () => {
      shown.value = PAGE;
      if (listEl.value) listEl.value.scrollTop = 0;
    });

    function onScroll(e) {
      const el = e.target;
      if (el.scrollTop + el.clientHeight > el.scrollHeight - 400 && shown.value < results.value.length) shown.value += PAGE;
    }

    const existingKeys = computed(() => new Set(props.existing.map(n => norm(n || ''))));
    const isExisting = ex => existingKeys.value.has(ex.key);
    const isPicked = ex => picked.value.includes(ex.n);

    function toggle(ex) {
      if (isExisting(ex)) return;
      const i = picked.value.indexOf(ex.n);
      if (i >= 0) picked.value.splice(i, 1);
      else picked.value.push(ex.n);
    }

    // The typed name, offered as the user's own exercise when the library has no exact match
    const custom = computed(() => {
      const name = query.value.trim().replace(/\s+/g, ' ');
      if (!name) return '';
      const k = norm(name);
      if (!k || LIB.some(ex => ex.key === k) || existingKeys.value.has(k)) return '';
      return name;
    });
    const customPicked = computed(() => custom.value && picked.value.includes(custom.value));
    function toggleCustom() {
      const i = picked.value.indexOf(custom.value);
      if (i >= 0) picked.value.splice(i, 1);
      else picked.value.push(custom.value);
    }

    function openGroup(g) { group.value = g; }
    function back() { group.value = null; }
    function clearQuery() { query.value = ''; searchEl.value?.focus(); }

    function done() {
      if (picked.value.length) emit('add', [...picked.value]);
      emit('close');
    }

    function onKey(e) { if (e.key === 'Escape') emit('close'); }
    onMounted(() => document.addEventListener('keydown', onKey));
    onUnmounted(() => document.removeEventListener('keydown', onKey));

    return {
      query, group, picked, layout, listEl, searchEl, groupCards, results, visible, showGroups,
      onScroll, isExisting, isPicked, toggle, custom, customPicked, toggleCustom,
      openGroup, back, clearQuery, done,
      ICON_SEARCH, ICON_BACK, ICON_X, ICON_GRID, ICON_LIST, ICON_CHECK, ICON_PLUS
    };
  },
  template: `
    <div class="overlay-backdrop" @click.self="$emit('close')">
      <div class="bottom-sheet ex-picker" role="dialog" aria-modal="true" aria-label="Add exercises">
        <div class="exp-head">
          <button v-if="group" class="icon-btn" aria-label="All muscle groups" @click="back" v-html="ICON_BACK"></button>
          <p class="exp-title">{{ group ? group.label : 'Add exercises' }}</p>
          <button v-if="!showGroups" class="icon-btn" :aria-label="layout === 'grid' ? 'Show as list' : 'Show as tiles'"
            @click="layout = layout === 'grid' ? 'list' : 'grid'" v-html="layout === 'grid' ? ICON_LIST : ICON_GRID"></button>
          <button class="icon-btn" aria-label="Close" @click="$emit('close')" v-html="ICON_X"></button>
        </div>

        <label class="exp-search">
          <span v-html="ICON_SEARCH"></span>
          <input ref="searchEl" v-model="query" type="search" enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false"
            :placeholder="group ? 'Search ' + group.label.toLowerCase() : 'Search all exercises'" aria-label="Search exercises" />
          <button v-if="query" class="exp-clear" aria-label="Clear search" @click.prevent="clearQuery" v-html="ICON_X"></button>
        </label>

        <div ref="listEl" class="exp-body" @scroll.passive="onScroll">
          <!-- Muscle groups -->
          <div v-if="showGroups" class="exp-grid exp-grid--groups">
            <button v-for="g in groupCards" :key="g.key" class="exp-tile" @click="openGroup(g)">
              <BodyFigure :primary="g.primary" :secondary="g.secondary" />
              <span class="exp-name">{{ g.label }}</span>
              <span class="exp-sub">{{ g.count }} exercises</span>
            </button>
          </div>

          <template v-else>
            <p class="exp-count">{{ results.length }} {{ results.length === 1 ? 'exercise' : 'exercises' }}<template v-if="group && query.trim()"> in {{ group.label }}</template></p>

            <div :class="layout === 'grid' ? 'exp-grid exp-grid--ex' : 'exp-list'">
              <button v-for="ex in visible" :key="ex.i"
                :class="['exp-tile', isPicked(ex) ? 'is-picked' : '', isExisting(ex) ? 'is-existing' : '']"
                :aria-pressed="isPicked(ex)" :disabled="isExisting(ex)" @click="toggle(ex)">
                <ExerciseImage v-if="ex.img" :slug="ex.img" />
                <BodyFigure v-else :primary="ex.m" :secondary="ex.s" />
                <span class="exp-text">
                  <span class="exp-name">{{ ex.n }}</span>
                  <span class="exp-sub">{{ isExisting(ex) ? 'Already in session' : ex.eq }}</span>
                </span>
                <span v-if="isPicked(ex)" class="exp-check" v-html="ICON_CHECK"></span>
              </button>
            </div>

            <button v-if="custom" :class="['exp-custom', results.length ? 'mt-3' : '', customPicked ? 'is-picked' : '']" @click="toggleCustom">
              <span class="exp-custom-ic" v-html="customPicked ? ICON_CHECK : ICON_PLUS"></span>
              <span>Add “{{ custom }}” as your own exercise</span>
            </button>

            <p v-if="results.some(ex => ex.img)" class="exp-credit">
              Exercise drawings: <a href="https://github.com/everkinetic/data" target="_blank" rel="noopener">Everkinetic</a>,
              <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a>, resized and recoloured.
            </p>
            <p v-if="!results.length && !custom" class="exp-empty">No exercises match “{{ query }}”.</p>
            <p v-else-if="!results.length" class="exp-empty">Nothing in the library matches. You can add it as your own exercise.</p>
          </template>
        </div>

        <div class="exp-foot">
          <button class="btn btn-primary" style="width:100%;" @click="done">
            {{ picked.length ? 'Add ' + picked.length + (picked.length === 1 ? ' exercise' : ' exercises') : 'Done' }}
          </button>
        </div>
      </div>
    </div>
  `
};
