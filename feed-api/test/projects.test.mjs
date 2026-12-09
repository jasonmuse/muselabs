// Tests for the 🗂️ Projects tab's board reader (feed-api/projects.js). Made-up board, never the real one.
// Run: node --test feed-api/test/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBoard } from '../projects.js';

const BOARD = `# 🗂️ Projects board
Updated: 2026-12-09 08:25 ET · Claude (a test)

## 🙋 Waiting on Moo
### 🔥 Now
1. **Sample App** · **Try the new build** · It's in TestFlight. · [Build](https://example.com/build)
2. **Tiny Game** · **Pick a name** · Three ideas wait.
not an item line
### 🧊 Can wait
3. **Sample App** · **Clear old files** · Whenever.

## 🤖 Agents
- **Claude** · Sample App · busy

## 🏗️ Projects
### 🔨 Building now
#### Sample App · the made-up one
- **Status:** Live: **1.0** since today
- **Last:** 2026-12-08 · 9:00pm: shipped [#3](https://github.com/x/y/pull/3)
- **In flight:** —
- **Needs you:** nothing new
- **Next:** more tests
- **Links:** [Chat](https://claude.ai/code/session_x) · [Bad](http://plain.example) · [Repo](https://github.com/x/y)
- **Unknown:** ignored
#### Sample App · a second block with the same name
- **Status:** odd
### 💤 Parked
#### Tiny Game
- **Status:** paused
- **Last:** 2026-10-01

## 📏 How this board stays current
#### Not a project
- **Status:** never read
`;

test('reads the update line, the 🙋 list and every project', () => {
  const b = parseBoard(BOARD);
  assert.equal(b.at, '2026-12-09T13:25:00.000Z'); // 8:25am EST
  assert.equal(b.by, 'Claude (a test)');
  assert.equal(b.todo.length, 3);
  assert.deepEqual(b.todo[0], { tier: 'Now', project: 'Sample App', item: 'Try the new build', detail: "It's in TestFlight.", link: { label: 'Build', url: 'https://example.com/build' } });
  assert.equal(b.todo[2].tier, 'Can wait');
  assert.equal(b.todo[1].link, null);
  assert.deepEqual(b.projects.map((p) => p.id), ['sample-app', 'sample-app-2', 'tiny-game']);
  const [a, , t] = b.projects;
  assert.equal(a.aka, 'the made-up one');
  assert.equal(a.group, 'Building now');
  assert.equal(a.groupEmoji, '🔨');
  assert.equal(a.lastDay, '2026-12-08');
  assert.match(a.last, /^9:00pm: shipped/);
  assert.equal(a.inFlight, ''); // "—" is empty
  assert.equal(a.needsYou, ''); // "nothing new" is empty
  assert.deepEqual(a.links.map((l) => l.label), ['Chat', 'Repo']); // https only
  assert.equal(t.group, 'Parked');
  assert.equal(t.groupOrder, 2);
  assert.equal(t.last, '');
});

test('daylight saving: a summer time is EDT', () => {
  const b = parseBoard(BOARD.replace('2026-12-09 08:25', '2026-07-01 08:25'));
  assert.equal(b.at, '2026-07-01T12:25:00.000Z');
});

test('nothing to read gives null', () => {
  assert.equal(parseBoard(null), null);
  assert.equal(parseBoard(''), null);
  assert.equal(parseBoard('# just a title\n'), null);
});

test('long words are capped', () => {
  const b = parseBoard(BOARD.replace('more tests', 'x'.repeat(5000)));
  assert.ok(b.projects[0].next.length <= 600);
});
