# Gymus design language

Gymus should feel calm, soft and roomy: warm off-white surfaces, generous
rounding, big numbers where they matter and quiet everything else. These rules
are backed by the CSS tokens in `index.html` (`:root`).

## Principles

1. **One hero per screen.** Each screen has a single thing you look at most
   (on the session screen, the running clock). It gets the largest type; every
   other element steps back.
2. **Show, don't make people read.** Prefer shapes, counts and position over
   sentences (the session stepper, set dots, numbered sessions).
3. **Quiet controls, clear actions.** One filled button per view for the main
   action. Secondary actions are outlined or plain text. Destructive or rare
   actions are never the most prominent thing.
4. **Soft, not loose.** Rounded and airy, but aligned to a grid. Symmetric
   padding; columns line up across rows.

## Colour

Dark theme (`html[data-theme="dark"]`) inverts the same warm neutrals;
accent colours (sage default, ocean, terracotta, violet) swap only
`--accent`/`--accent-dark`. Both are per-device choices in the menu
(Appearance), applied before first paint by the inline script in
`index.html` and kept in sync by `appearance.js`. Chart colours are read
from the CSS tokens when a chart is built.

| Token | Use |
| --- | --- |
| `--bg` | Page background |
| `--bg-card` | Cards, sheets, pinned footer |
| `--bg-card-alt` | Inner panels, chips, ghost buttons |
| `--text-primary` / `--text-secondary` / `--text-muted` | Text, supporting text, placeholders only |
| `--accent` / `--accent-dark` | Progress, success, links |
| `--danger` | Only while a destructive action is being pressed or confirmed |

## Type scale

| Token | Size | Use |
| --- | --- | --- |
| `--fs-hero` | 64px / 800 | The one number you watch (session clock) |
| `--fs-title` | 24px / 800 | Screen subject (exercise name). Long text steps down to `--fs-heading`, never truncated |
| `--fs-heading` | 20px / 700 | Section titles |
| `--fs-value` | 22px / 700 | Key figures inside panels (last time: 3 × 100) |
| `--fs-body` | 16px | Body, inputs, buttons |
| `--fs-small` | 14px | Supporting text, header text buttons |
| `--fs-label` | 11px / 700, caps, 1.2px tracking, `--text-secondary` | The **only** caps label style (`.label`) |

Numbers that tick use `font-variant-numeric: tabular-nums`. Weights are shown
as reps × weight with no unit (10 × 145); the unit appears only on the weight
picker.

## Shape

| Token | Radius | Use |
| --- | --- | --- |
| `--radius` | 18px | Cards, bottom sheets |
| `--radius-sm` | 12px | Buttons, inputs, inner panels |
| `--radius-xs` | 8px | Chips, small badges |
| — | 999px / 50% | Pills, dots, round icon buttons |

## Spacing

4px grid: `--space-1` 4 · `--space-2` 8 · `--space-3` 12 · `--space-4` 16 ·
`--space-5` 24 · `--space-6` 32. Screen gutter is 16px. Items in a list sit 8 to 12px
apart; sections sit 24 to 32px apart.

## Buttons

- Height 52px, `--radius-sm`, 16px / 600 text. No emoji in buttons.
- Main actions live in the **pinned footer** (`.footer-bar`): secondary on the
  left (outlined), primary on the right (filled).
- Width ratio: equal (1 : 1) when both actions are equally likely (Previous /
  Continue); 1 : 2 when the secondary is rare (Skip set / Ready).
- Header actions are text buttons (`.header-end`) or bare icons, never filled
  chips. Both sit in `--text-secondary`; a soft `--bg-card-alt` pill or circle
  appears only while pressed.

## Touch

Every tap target is at least 44 × 44px, even when the icon is smaller (it
overhangs padding rather than shrinking the hit area).

## Overlays

- The menu lies **under** the page: the page slides right to uncover it
  (menu button or a swipe right), stays visible and dimmed beside it, and
  closes with a tap on it, a swipe left or the menu button. No close button.
  The logo lives only in the menu (the app header has none and no bottom
  line). Dimming is mirrored: the menu starts dark and clears as it opens
  while the page darkens in step.

- A list opened from a control unfolds **from that control** (the exercise
  picker drops down under the title and closes by tapping outside, tapping the
  title again or Escape). Bottom sheets are for confirmations only.
- The same state looks the same everywhere: current = dark, done = green tick,
  started = green ring, waiting = grey dot.

## Data and charts

- Training is counted in **working sets**; strength in the **top weight**
  lifted per exercise (best set for bodyweight moves). Estimated 1RM is a
  quiet grey reference line on the exercise chart, never the headline. Lines
  are solid while training and dashed across breaks, all of them alike. Tonnage (sets × reps × kg) is not
  shown: summed across different lifts it tracks which day it was, not progress.
- One accent colour for every chart. The current or latest item is drawn in
  `--accent-dark`; everything else in `--accent`.
- Changes are shown as absolute numbers (+2.5, −1), never percentages, and only
  improvements are coloured (`--accent-dark`); a drop stays muted.
- Lists of things with a trend use one row each: name and a quiet subline on the
  left, a small sparkline, the current value on the right.

### Stable screens
A screen that repeats (each set, each question) keeps its shape: reserve the space for content that will appear later instead of letting it push things around. Lists the user scans are grouped the way they meet the items in real life (exercises by programme session, in session order).
