// Tests for the pure sync helpers. Run: node --test sync.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalStringify, hashSnapshot, decideSync, normalizeInviteCode, sha256Hex, validateMusicPost, validateChatMessage } from './sync.js';

test('canonicalStringify ignores object key order', () => {
  const a = { programs: [{ id: 1, name: 'A' }], sessionLogs: [] };
  const b = { sessionLogs: [], programs: [{ name: 'A', id: 1 }] };
  assert.equal(canonicalStringify(a), canonicalStringify(b));
});

test('canonicalStringify treats Dates like their ISO strings', () => {
  const withDate = { programs: [{ id: 1, createdAt: new Date('2026-12-13T10:00:00.000Z') }] };
  const withString = { programs: [{ id: 1, createdAt: '2026-12-13T10:00:00.000Z' }] };
  assert.equal(canonicalStringify(withDate), canonicalStringify(withString));
});

test('canonicalStringify drops undefined object values, keeps array order', () => {
  assert.equal(canonicalStringify({ a: 1, b: undefined }), '{"a":1}');
  assert.notEqual(canonicalStringify([1, 2]), canonicalStringify([2, 1]));
});

test('hashSnapshot is stable across key order and Date/string forms', async () => {
  const a = { programs: [{ id: 1, createdAt: new Date('2026-12-13T10:00:00.000Z') }], sessionLogs: [{ id: 9 }] };
  const b = { sessionLogs: [{ id: 9 }], programs: [{ createdAt: '2026-12-13T10:00:00.000Z', id: 1 }] };
  const [ha, hb] = await Promise.all([hashSnapshot(a), hashSnapshot(b)]);
  assert.equal(ha, hb);
  assert.match(ha, /^[0-9a-f]{64}$/);
});

test('hashSnapshot changes when the data changes', async () => {
  const a = await hashSnapshot({ sessionLogs: [{ id: 1, weight: 60 }] });
  const b = await hashSnapshot({ sessionLogs: [{ id: 1, weight: 62.5 }] });
  assert.notEqual(a, b);
});

const base = {
  localHash: 'local',
  lastSyncedHash: 'synced',
  remoteHash: 'remote',
  remoteRevision: 3,
  lastSyncedRevision: 3,
  hasRemote: true,
  hasLocalData: true,
};

test('decideSync: no cloud row yet → first-push', () => {
  assert.equal(decideSync({ ...base, hasRemote: false, remoteRevision: null }), 'first-push');
});

test('decideSync: identical hashes → in-sync even without metadata', () => {
  assert.equal(decideSync({ ...base, localHash: 'same', remoteHash: 'same', lastSyncedHash: null, lastSyncedRevision: null }), 'in-sync');
});

test('decideSync: new empty device with cloud data → first-pull', () => {
  assert.equal(decideSync({ ...base, lastSyncedHash: null, lastSyncedRevision: null, hasLocalData: false }), 'first-pull');
});

test('decideSync: new device with its own data and cloud data → conflict', () => {
  assert.equal(decideSync({ ...base, lastSyncedHash: null, lastSyncedRevision: null, hasLocalData: true }), 'conflict');
});

test('decideSync: only local changed → push', () => {
  assert.equal(decideSync({ ...base, localHash: 'changed' }), 'push');
});

test('decideSync: nothing changed → in-sync', () => {
  assert.equal(decideSync({ ...base, localHash: 'synced' }), 'in-sync');
});

test('decideSync: only cloud changed → pull', () => {
  assert.equal(decideSync({ ...base, localHash: 'synced', remoteRevision: 4 }), 'pull');
});

test('decideSync: both changed → conflict', () => {
  assert.equal(decideSync({ ...base, localHash: 'changed', remoteRevision: 4 }), 'conflict');
});

test('decideSync: cloud revision went backwards → conflict', () => {
  assert.equal(decideSync({ ...base, localHash: 'synced', remoteRevision: 2 }), 'conflict');
});

test('normalizeInviteCode uppercases and strips spaces', () => {
  assert.equal(normalizeInviteCode(' gym-ab12-cd34 '), 'GYM-AB12-CD34');
  assert.equal(normalizeInviteCode(''), '');
  assert.equal(normalizeInviteCode(null), '');
});

test('sha256Hex matches the known SHA-256 of "abc"', async () => {
  assert.equal(
    await sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('validateMusicPost trims fields and keeps a valid post', () => {
  const { value, error } = validateMusicPost({
    displayName: '  Burak ', title: '  Eye of the Tiger ', artist: ' Survivor ',
    link: 'https://open.spotify.com/track/abc', note: ' Leg day. ',
  });
  assert.equal(error, undefined);
  assert.deepEqual(value, {
    display_name: 'Burak', title: 'Eye of the Tiger', artist: 'Survivor',
    link: 'https://open.spotify.com/track/abc', note: 'Leg day.',
  });
});

test('validateMusicPost requires a name and a song title', () => {
  assert.match(validateMusicPost({ title: 'Song' }).error, /name/);
  assert.match(validateMusicPost({ displayName: 'Burak' }).error, /title/);
  assert.match(validateMusicPost({ displayName: '  ', title: '  ' }).error, /name/);
});

test('validateMusicPost forgives a missing link scheme', () => {
  const { value } = validateMusicPost({
    displayName: 'Burak', title: 'Song', link: 'open.spotify.com/track/abc',
  });
  assert.equal(value.link, 'https://open.spotify.com/track/abc');
});

test('validateMusicPost rejects non-http links', () => {
  for (const link of ['javascript:alert(1)', 'data:text/html,hi', 'ftp://example.com/x']) {
    assert.match(
      validateMusicPost({ displayName: 'Burak', title: 'Song', link }).error,
      /http/);
  }
});

test('validateMusicPost caps field lengths', () => {
  const { value } = validateMusicPost({
    displayName: 'n'.repeat(80), title: 't'.repeat(200),
    artist: 'a'.repeat(200), note: 'x'.repeat(900),
  });
  assert.equal(value.display_name.length, 40);
  assert.equal(value.title.length, 120);
  assert.equal(value.artist.length, 120);
  assert.equal(value.note.length, 500);
});

test('validateChatMessage trims name and body', () => {
  const { value, error } = validateChatMessage({ displayName: ' Burak ', body: '  Leg day? ' });
  assert.equal(error, undefined);
  assert.deepEqual(value, { display_name: 'Burak', body: 'Leg day?' });
});

test('validateChatMessage requires a name and a message', () => {
  assert.match(validateChatMessage({ body: 'hi' }).error, /name/);
  assert.match(validateChatMessage({ displayName: 'Burak', body: '   ' }).error, /message/);
});

test('validateChatMessage caps lengths', () => {
  const { value } = validateChatMessage({
    displayName: 'n'.repeat(80), body: 'x'.repeat(900),
  });
  assert.equal(value.display_name.length, 40);
  assert.equal(value.body.length, 500);
});
