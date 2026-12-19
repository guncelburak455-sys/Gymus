// exercise-picker.js — pick exercises from the built-in library by muscle group or by name

import { EXERCISES } from './exercise-library.js';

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

// Group order: staples first, then the rest alphabetically
const byPopularity = (a, b) => (a.pop - b.pop) || a.key.localeCompare(b.key);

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
    scored.push({ ex, score });
  }
  scored.sort((a, b) => b.score - a.score || a.ex.key.length - b.ex.key.length || a.ex.key.localeCompare(b.ex.key));
  return scored.map(s => s.ex);
}

// ── Body figure: a small drawn body with the worked muscles filled in ───────
// Original artwork (plain SVG shapes). Front view for front muscles, back view
// for back muscles; primary muscles in the accent colour, secondary ones paler.
const BACK_MUSCLES = ['lats', 'midback', 'lowerback', 'traps', 'triceps', 'glutes', 'hamstrings'];

// Shapes are drawn for the figure's left side and mirrored, unless `mid` (on the centre line).
// l: a round-ended limb segment [x1, y1, x2, y2, width]; c: a circle [cx, cy, r]; d: a path.
const BASE = [
  { c: [50, 10, 7.5], mid: true },
  { d: 'M45.5 15h9v9h-9z', mid: true },
  { d: 'M36 23Q50 20 64 23L62.5 46Q60 58 61.5 70H38.5Q40 58 37.5 46Z', mid: true },
  { l: [33.5, 27, 28.5, 48, 8.5] }, { l: [28.5, 48, 25.5, 68, 6.5] }, { c: [25, 72.5, 3.2] },
  { l: [44.5, 71, 43.5, 96, 11.5] }, { l: [43.5, 97, 43.5, 116, 8] }, { d: 'M38 116h9v3.5h-9z' },
];
const MUSCLES = {
  front: {
    neck:      [{ d: 'M46 17.5h8v6h-8z', mid: true }],
    shoulders: [{ c: [35, 27.5, 5.6] }],
    chest:     [{ d: 'M40.5 26.5Q47 25.5 49.3 27.5V39Q44 41.5 39.5 37.5Z' }],
    abs:       [{ d: 'M43.5 42h13v18q0 4-3 5h-7q-3-1-3-5z', mid: true }],
    biceps:    [{ l: [32, 32, 29.5, 45, 6] }],
    forearms:  [{ l: [28, 51, 26, 64, 5] }],
    abductors: [{ l: [40, 68.5, 40.3, 77, 3.4] }],
    adductors: [{ l: [48, 74, 47.5, 85, 3.4] }],
    quads:     [{ l: [44, 75, 43.6, 92, 8.5] }],
    calves:    [{ l: [43.5, 101, 43.5, 112, 5] }],
  },
  back: {
    neck:      [{ d: 'M46 17.5h8v4h-8z', mid: true }],
    traps:     [{ d: 'M45 20.5h10l8.5 5L50 36 36.5 25.5Z', mid: true }],
    shoulders: [{ c: [35, 27.5, 5.6] }],
    lats:      [{ d: 'M38.5 31L47 39.5 45.5 56Q41 52 39.5 45Z' }],
    midback:   [{ d: 'M47.5 38.5L50 36.5 52.5 38.5V51h-5z', mid: true }],
    lowerback: [{ d: 'M44.5 55h11v8q0 3-3 3h-5q-3 0-3-3z', mid: true }],
    triceps:   [{ l: [32, 32, 29.5, 45, 6] }],
    forearms:  [{ l: [28, 51, 26, 64, 5] }],
    glutes:    [{ c: [44.5, 72.5, 5.8] }],
    abductors: [{ l: [39.5, 68, 39.8, 75, 3.4] }],
    adductors: [{ l: [48.3, 77, 47.8, 86, 3] }],
    hamstrings:[{ l: [44, 81, 43.6, 94, 8.5] }],
    calves:    [{ l: [43.5, 99.5, 43.5, 112, 6.5] }],
  }
};
const CARDIO_PATH = 'M50 98C30 84 14 70 14 52c0-11 8-19 18-19 7 0 13 4 18 10 5-6 11-10 18-10 10 0 18 8 18 19 0 18-16 32-36 46z';

// One shape object → the SVG elements for it, mirrored to the right side unless `mid`
function expand(sh, cls) {
  const out = [];
  const add = (mirror) => {
    const m = x => mirror ? 100 - x : x;
    if (sh.c) out.push({ tag: 'circle', attrs: { cx: m(sh.c[0]), cy: sh.c[1], r: sh.c[2] }, cls });
    else if (sh.l) out.push({ tag: 'line', attrs: { x1: m(sh.l[0]), y1: sh.l[1], x2: m(sh.l[2]), y2: sh.l[3], 'stroke-width': sh.l[4] }, cls: cls + ' bf-limb' });
    else out.push({ tag: 'path', attrs: { d: sh.d, transform: mirror ? 'matrix(-1 0 0 1 100 0)' : null }, cls });
  };
  add(false);
  if (!sh.mid) add(true);
  return out;
}
const BASE_ELS = BASE.flatMap(sh => expand(sh, 'bf-base'));

export const BodyFigure = {
  props: { primary: { type: Array, default: () => [] }, secondary: { type: Array, default: () => [] }, cardio: Boolean },
  setup(props) {
    const view = computed(() => {
      const p = props.primary;
      if (!p.length) return 'front';
      const back = p.filter(m => BACK_MUSCLES.includes(m)).length;
      return back * 2 >= p.length ? 'back' : 'front';
    });
    const els = computed(() => {
      const out = [...BASE_ELS];
      const shapes = MUSCLES[view.value];
      // Secondary first so primary sits on top
      for (const [list, cls] of [[props.secondary, 'bf-s'], [props.primary, 'bf-p']])
        for (const m of list) for (const sh of (shapes[m] || [])) out.push(...expand(sh, cls));
      return out;
    });
    return { els, CARDIO_PATH };
  },
  template: `
    <svg class="body-fig" viewBox="0 0 100 122" aria-hidden="true">
      <path v-if="cardio" :d="CARDIO_PATH" class="bf-p" />
      <template v-else>
        <component v-for="(e, i) in els" :key="i" :is="e.tag" v-bind="e.attrs" :class="e.cls" />
      </template>
    </svg>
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
  components: { BodyFigure },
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
      // Glutes & hips: the back view with the glutes filled reads better than three small spots
      const primary = g.key === 'glutes' ? ['glutes'] : (g.muscles || []);
      const secondary = g.key === 'stretch' ? ['chest', 'shoulders', 'abs', 'quads', 'calves'] : [];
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
          <div v-if="showGroups" class="exp-grid">
            <button v-for="g in groupCards" :key="g.key" class="exp-tile" @click="openGroup(g)">
              <BodyFigure :primary="g.primary" :secondary="g.secondary" :cardio="g.key === 'cardio'" />
              <span class="exp-name">{{ g.label }}</span>
              <span class="exp-sub">{{ g.count }} exercises</span>
            </button>
          </div>

          <template v-else>
            <p class="exp-count">{{ results.length }} {{ results.length === 1 ? 'exercise' : 'exercises' }}<template v-if="group && query.trim()"> in {{ group.label }}</template></p>

            <div :class="layout === 'grid' ? 'exp-grid' : 'exp-list'">
              <button v-for="ex in visible" :key="ex.i"
                :class="['exp-tile', isPicked(ex) ? 'is-picked' : '', isExisting(ex) ? 'is-existing' : '']"
                :aria-pressed="isPicked(ex)" :disabled="isExisting(ex)" @click="toggle(ex)">
                <BodyFigure :primary="ex.m" :secondary="ex.s" :cardio="ex.c === 'c'" />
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
