// Tests for the Stream's gist and its little box (feed-api/gist.js): the story's own first sentence or two, the game
// it's about from its own tags, and a release time turned into Eastern. No AI, no fetches. Run: node --test feed-api/test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { gamesOf, gistOf, pageFacts, releaseOf } from '../gist.js';
import { parseFeed, plainText } from '../stream.js';

const ET = (ms) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

test('the gist is the first sentence or two, cut where a sentence ends', () => {
  assert.equal(gistOf('Short and sweet.'), 'Short and sweet.');
  const long = 'Team Cherry put out a new trailer for the DLC today. It shows three new bosses and a boat. ' + 'More words about everything else that happens in the trailer and after it. '.repeat(5);
  assert.equal(gistOf(long), 'Team Cherry put out a new trailer for the DLC today. It shows three new bosses and a boat. More words about everything else that happens in the trailer and after it.');
  assert.ok(gistOf(long).length <= 240);
  const run = 'one two three '.repeat(40);
  assert.ok(gistOf(run).endsWith('…') && gistOf(run).length <= 240, 'no sentence end in reach: cut at a word');
});

test('a feed with only a teaser falls through to its full text', () => {
  const xml = `<rss><channel><item><title>A thing happened</title><link>https://kotaku.com/a</link><pubDate>${new Date(Date.UTC(2026, 11, 9, 15)).toUTCString()}</pubDate>
    <description>Comments</description><content:encoded><![CDATA[<p>The real story starts here. And goes on.</p>]]></content:encoded></item></channel></rss>`;
  const [it] = parseFeed(xml, { id: 'kotaku', name: 'Kotaku', topic: 'games' }, { now: Date.UTC(2026, 11, 9, 16) });
  assert.equal(it.summary, 'The real story starts here. And goes on.');
});

test('the game box: tags that name a game, not a section, and not one the title already says', () => {
  assert.deepEqual(gamesOf(['News', 'Nintendo Switch 2', 'Hollow Knight: Silksong', 'Team Cherry'], 'What time does the Silksong DLC release?'), ['Team Cherry']);
  assert.deepEqual(gamesOf(['Reviews', 'Metroid Prime 4: Beyond', 'PlayStation 5'], 'This one is great'), ['Metroid Prime 4: Beyond']);
  assert.deepEqual(gamesOf(['news', 'games', 'Deals', 'PC'], 'x'), [], 'nothing but sections: no box');
  assert.equal(gamesOf(['Alpha One', 'Beta Two', 'Gamma Three'], 'x').length, 2, 'two at most');
  // On purpose: a tag that starts lowercase is a site's section or slug ("hollow-knight", "pc gaming"), not a name as
  // the game writes it, so it never makes a box. A feed that writes every tag lowercase gets no game chips.
  assert.deepEqual(gamesOf(['hollow knight silksong', 'pc gaming', 'nintendo'], 'x'), [], 'lowercase tags: no box');
  assert.deepEqual(gamesOf(['hollow knight silksong', 'Hollow Knight: Silksong'], 'x'), ['Hollow Knight: Silksong'], 'the named one still counts');
  const xml = `<rss><channel><item><title>Big patch is out</title><link>https://kotaku.com/b</link><pubDate>${new Date(Date.UTC(2026, 11, 9, 15)).toUTCString()}</pubDate>
    <category><![CDATA[News]]></category><category>Elden Ring Nightreign</category><description>Patch notes.</description></item></channel></rss>`;
  const [it] = parseFeed(xml, { id: 'kotaku', name: 'Kotaku', topic: 'games' }, { now: Date.UTC(2026, 11, 9, 16) });
  assert.deepEqual(it.games, ['Elden Ring Nightreign']);
  const [ai] = parseFeed(xml, { id: 'verge', name: 'The Verge', topic: 'ai' }, { now: Date.UTC(2026, 11, 9, 16) });
  assert.equal(ai.games, undefined, 'only the games topic gets a game box');
});

test('a release time, said in Pacific, comes out in Eastern; a day alone stays a day', () => {
  const time = Date.UTC(2026, 11, 9, 18); // Wed Dec 9, 2026
  const r = releaseOf({ title: 'What time does the Silksong Sea of Sorrow DLC release in your time zone?', summary: 'It goes live on December 11 at 10am PT.', time });
  assert.equal(r.time, true);
  assert.equal(ET(r.at), 'Dec 11, 2026, 1:00 PM');
  const d = releaseOf({ title: 'Metroid launches Feb. 4th, 2027', summary: '', time });
  assert.equal(d.time, false);
  assert.match(ET(d.at), /^Feb 4, 2027/);
  const gmt = releaseOf({ title: 'Game X comes out tomorrow', summary: 'Unlocks at 18:00 GMT on 10 December.', time });
  assert.equal(ET(gmt.at), 'Dec 10, 2026, 1:00 PM');
  const summer = releaseOf({ title: 'Launches July 1 at 9am PT', summary: '', time: Date.UTC(2027, 5, 1) });
  assert.equal(ET(summer.at), 'Jul 1, 2027, 12:00 PM', 'summer time on both coasts');
  const jan = releaseOf({ title: 'It releases January 3', summary: '', time });
  assert.match(ET(jan.at), /^Jan 3, 2027/, 'a January date in a December story is next year');
});

test('no release words, or nothing like a date: no box', () => {
  const time = Date.UTC(2026, 11, 9, 18);
  assert.equal(releaseOf({ title: 'I played it on December 11', summary: 'It was fine.', time }), null);
  assert.equal(releaseOf({ title: 'The new trailer is out now', summary: 'Watch it.', time }), null);
  assert.equal(releaseOf({ title: 'Releases in 2031', summary: '', time }), null);
});

test('an article page gives its description and its tags, nothing else', () => {
  const html = `<html><head><title>x</title><meta property="og:description" content="The gist &amp; more."><meta name="description" content="second">
    <meta property="article:tag" content="Hollow Knight: Silksong"><meta property="article:tag" content="News"><meta name="keywords" content="Team Cherry, DLC">
    <script>alert(1)</script></head><body>secret body</body></html>`;
  const f = pageFacts(html, plainText);
  assert.equal(f.description, 'The gist & more.');
  assert.deepEqual(f.tags, ['Hollow Knight: Silksong', 'News', 'Team Cherry', 'DLC']);
  assert.deepEqual(pageFacts('', plainText), { description: '', tags: [] });
});
