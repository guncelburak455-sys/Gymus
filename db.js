// db.js — Dexie database layer for Gymus

const db = new Dexie('GymDB');

db.version(1).stores({
  programs:         '++id, name, createdAt',
  sessionTemplates: '++id, programId, sessionIndex',
  sessionLogs:      '++id, templateId, cycleNumber, sessionIndex, startedAt',
  appState:         'id',
  exerciseDefaults: 'exerciseId'   // persistent drum value per exercise
});

// Pomodoros and runs are personal data like workouts: on this phone only
// (they travel with the backup / cloud-sync snapshot below). A run's route
// never reaches the shared tables; sharing publishes a summary (sync.js).
db.version(2).stores({
  pomodoros: '++id, day, completedAt',
  runs:      '++id, startedAt',
});

// ── Boot ─────────────────────────────────────────────────────────────────────
async function initDB() {
  let state = await db.appState.get(1);
  if (!state) {
    state = { id: 1, activeProgramId: null, currentCycleNumber: 1, currentSessionIndex: 0, activeSessionLog: null };
    await db.appState.put(state);
  }
  if (navigator.storage?.persist) {
    const ok = await navigator.storage.persist();
    if (!ok) { /* storage persistence denied — expected on localhost */ }
  }
  return state;
}

// ── AppState ──────────────────────────────────────────────────────────────────
async function getAppState() { return db.appState.get(1); }
async function patchAppState(updates) { return db.appState.update(1, plain(updates)); }

// ── Programs ──────────────────────────────────────────────────────────────────
async function getActiveProgram() {
  const s = await getAppState();
  if (!s?.activeProgramId) return null;
  return db.programs.get(s.activeProgramId);
}

// Strip Vue reactive Proxies before any IndexedDB write
function plain(v) { return JSON.parse(JSON.stringify(v)); }

async function saveProgram(name, sessionCount) {
  const id = await db.programs.add(plain({ name, sessionCount, createdAt: new Date() }));
  await patchAppState({ activeProgramId: id, currentCycleNumber: 1, currentSessionIndex: 0 });
  return id;
}

async function deleteActiveProgram() {
  const s = await getAppState();
  if (!s?.activeProgramId) return;
  const templates = await db.sessionTemplates.where('programId').equals(s.activeProgramId).toArray();
  await Promise.all(templates.map(t => db.sessionTemplates.delete(t.id)));
  await db.programs.delete(s.activeProgramId);
  await patchAppState({ activeProgramId: null, activeSessionLog: null, currentCycleNumber: 1, currentSessionIndex: 0 });
}

// ── SessionTemplates ──────────────────────────────────────────────────────────
async function getTemplates(programId) {
  return db.sessionTemplates.where('programId').equals(programId).sortBy('sessionIndex');
}

async function saveTemplate(tpl) {
  const clean = plain(tpl);
  if (clean.id) { await db.sessionTemplates.put(clean); return clean.id; }
  return db.sessionTemplates.add(clean);
}

async function deleteTemplate(id) { return db.sessionTemplates.delete(id); }

// ── SessionLogs ───────────────────────────────────────────────────────────────
async function getAllLogs() {
  return db.sessionLogs.orderBy('startedAt').reverse().toArray();
}

async function getLogsForTemplate(templateId) {
  return db.sessionLogs.where('templateId').equals(templateId).sortBy('startedAt');
}

async function getLastLogForTemplate(templateId) {
  const logs = await getLogsForTemplate(templateId);
  return logs[logs.length - 1] || null;
}

async function addSessionLog(log) { return db.sessionLogs.add(plain(log)); }
async function putSessionLog(log) { return db.sessionLogs.put(plain(log)); }

// ── Whole-database snapshot (backup file + optional cloud sync) ─────────────
// One snapshot shape everywhere: every table as an array of rows, exactly as
// the JSON backup file has always stored it.
const SNAPSHOT_TABLES = ['programs', 'sessionTemplates', 'sessionLogs', 'appState', 'exerciseDefaults', 'pomodoros', 'runs'];

async function collectSnapshot() {
  const out = {};
  for (const t of SNAPSHOT_TABLES) out[t] = await db[t].toArray();
  return out;
}

function isValidSnapshot(data) {
  return !!data && Array.isArray(data.programs) && Array.isArray(data.sessionTemplates);
}

// Replaces everything on this device with the snapshot, atomically.
async function applySnapshot(data) {
  await db.transaction('rw', SNAPSHOT_TABLES.map(t => db[t]), async () => {
    for (const t of SNAPSHOT_TABLES) {
      await db[t].clear();
      // plain(): callers may hand us Vue reactive Proxies (e.g. the restore
      // confirmation holds the parsed backup in a ref); IndexedDB's structured
      // clone rejects Proxies on iOS Safari with a DataCloneError.
      if (data[t]?.length) await db[t].bulkAdd(plain(data[t]));
    }
  });
}

// ── Pomodoros ────────────────────────────────────────────────────────────────
async function addPomodoro(p) { return db.pomodoros.add(plain(p)); }
async function deletePomodoro(id) { return db.pomodoros.delete(id); }
async function pomodorosForDay(day) {
  return db.pomodoros.where('day').equals(day).sortBy('completedAt');
}

// ── Runs ─────────────────────────────────────────────────────────────────────
async function addRun(run) { return db.runs.add(plain(run)); }
async function getRuns() { return db.runs.orderBy('startedAt').reverse().toArray(); }
async function updateRun(id, updates) { return db.runs.update(id, plain(updates)); }
async function deleteRun(id) { return db.runs.delete(id); }

export {
  db, initDB,
  addPomodoro, pomodorosForDay, deletePomodoro,
  addRun, getRuns, updateRun, deleteRun,
  getAppState, patchAppState,
  getActiveProgram, saveProgram, deleteActiveProgram,
  getTemplates, saveTemplate, deleteTemplate,
  getAllLogs, getLogsForTemplate, getLastLogForTemplate, addSessionLog, putSessionLog,
  SNAPSHOT_TABLES, collectSnapshot, isValidSnapshot, applySnapshot
};
