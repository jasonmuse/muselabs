// The Stream's gist and its little box (Moo, Dec 9: "when i expand it can just tell me the gist rq… be smart, no
// usage", then "another lil box that can tell me the game without me clicking on the article", and on a release-time
// story: "id want the release date in my timezone in the box bc i alr know its silkson"). No AI anywhere: the story's
// own words cut to a sentence or two, its own tags, and dates read with plain patterns and turned into Eastern time.

// The first sentence or two, at most `max` characters, cut at a sentence end when there's one in reach.
export function gistOf(text, max = 240) {
  const s = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  const ends = [...head.matchAll(/[.!?…](?:["'”’)\]]*)(?=\s+[A-Z“"'(\d])/g)].map((m) => m.index + m[0].length);
  const end = ends.length ? ends[ends.length - 1] : 0;
  if (end >= 60) return head.slice(0, end);
  const sp = head.lastIndexOf(' ', max - 1);
  return `${(sp > max * 0.6 ? head.slice(0, sp) : head.slice(0, max - 1)).replace(/[\s,;:.–—-]+$/, '')}…`;
}

// Tags every site uses that say nothing about which game it is.
const PLAIN_TAGS = new Set(`news,games,game,gaming,video games,videogames,video game,feature,features,review,reviews,guide,guides,
preview,previews,opinion,culture,deals,deal,trailer,trailers,pc,pc gaming,console,consoles,playstation,playstation 5,ps5,ps4,
xbox,xbox series x,xbox series x|s,xbox one,nintendo,nintendo switch,switch,nintendo switch 2,switch 2,steam,steam deck,
mobile,ios,android,vr,indie,indie games,esports,tech,entertainment,events,anime,movies,tv,trending,latest,top stories,
uncategorized,interview,interviews,list,lists,explainer,release date,release dates,update,updates,dlc,patch notes,
sony,microsoft,valve,epic games,epic games store,game pass,xbox game pass,playstation plus,free games,how to,tips,
nintendo direct,state of play,the game awards,summer game fest,gamescom,kotaku,polygon,ign,gamespot,pc gamer,
rock paper shotgun,eurogamer,the verge,role-playing game,rpg,action,adventure,platformer,metroidvania,roguelike,
shooter,strategy,horror,puzzle,simulation,sports,racing,fighting,mmo,multiplayer,co-op`.split(',').map((t) => t.trim()));

// Which games a story is about, from its own tags: the ones that read like a game's name, not a site's section, and
// not already said by the title (he can read that). At most two.
export function gamesOf(tags, title = '') {
  const t = String(title).toLowerCase();
  const out = [];
  for (const raw of Array.isArray(tags) ? tags : []) {
    const tag = String(raw).replace(/\s+/g, ' ').trim();
    const low = tag.toLowerCase();
    if (tag.length < 3 || tag.length > 48 || PLAIN_TAGS.has(low) || !/[A-Z0-9]/.test(tag) || /^[a-z]/.test(tag)) continue;
    if (/\b(?:news|review|guide|deals?|trailer|direct|showcase|awards?|sale|leaks?|rumou?rs?)\b/i.test(tag)) continue;
    const words = low.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2);
    if (t.includes(low) || (words.length && words.some((w) => w.length >= 5 && t.includes(w)))) continue; // the title says it
    if (out.some((g) => g.toLowerCase() === low)) continue;
    out.push(tag);
    if (out.length >= 2) break;
  }
  return out;
}

// ---------- a release time, in Eastern ----------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// Each zone a story might name: a fixed hour offset, or a place (so summer time comes out right).
const ZONES = {
  pt: 'America/Los_Angeles', pst: -8, pdt: -7, mt: 'America/Denver', mst: -7, mdt: -6, ct: 'America/Chicago', cst: -6, cdt: -5,
  et: 'America/New_York', est: -5, edt: -4, gmt: 0, utc: 0, bst: 1, cet: 1, cest: 2, jst: 9, kst: 9, aest: 10, aedt: 11,
};
const ZONE_WORD = Object.keys(ZONES).join('|');
const RELEASE = /\b(?:releas(?:e|es|ed|ing)|launch(?:es|ed|ing)?|comes? out|out (?:now|on|today|tomorrow)|arriv(?:es|ing)|drops?|unlocks?|goes live|premieres?|start time|kicks? off|in your time ?zone|what time|countdown|available (?:on|from))\b/i;

// The offset (in minutes) a place keeps at a moment.
function offsetAt(zone, ms) {
  if (typeof zone === 'number') return zone * 60;
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(ms));
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute) - ms) / 60e3);
}
// A wall-clock time in a zone, as a moment (the offset checked twice, for the days the clocks change).
function moment(y, mo, d, h, mi, zone) {
  const wall = Date.UTC(y, mo, d, h, mi);
  let at = wall - offsetAt(zone, wall) * 60e3;
  at = wall - offsetAt(zone, at) * 60e3;
  return at;
}
const dayParts = (ms, zone) => {
  const off = offsetAt(zone, ms) * 60e3; const d = new Date(ms + off);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate() };
};

// When a release story says the thing comes out: { at, time } (time false when only a day was given), or null. Only
// for a story about a release, only from its own words, and only a moment within a few months of the story.
export function releaseOf({ title = '', summary = '', time = Date.now() } = {}) {
  const text = `${title}. ${summary}`.replace(/\s+/g, ' ');
  if (!RELEASE.test(text)) return null;
  // a clock time with its zone: "10am PT", "1 p.m. ET", "18:00 GMT", "6pm (GMT)"
  const clock = new RegExp(`\\b(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?\\s*\\(?\\s*(${ZONE_WORD})\\b`, 'i').exec(text);
  // a day: "December 11", "Dec. 11th, 2026", "11 December", or an ISO date
  const mon = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
  let day = null;
  let m = new RegExp(`\\b${mon}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`, 'i').exec(text);
  if (m) day = { mo: MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()), d: Number(m[2]), y: m[3] ? Number(m[3]) : null };
  if (!day && (m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${mon}\\b(?:,?\\s+(\\d{4}))?`, 'i').exec(text))) day = { mo: MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()), d: Number(m[1]), y: m[3] ? Number(m[3]) : null };
  if (!day && (m = /\b(20\d{2})-(\d{2})-(\d{2})\b/.exec(text))) day = { y: Number(m[1]), mo: Number(m[2]) - 1, d: Number(m[3]) };
  if (day && (day.mo < 0 || day.d < 1 || day.d > 31)) day = null;
  let h = null; let mi = 0; let zone = ZONES.et;
  if (clock) {
    h = Number(clock[1]); mi = clock[2] ? Number(clock[2]) : 0;
    const half = (clock[3] || '').replace(/\./g, '').toLowerCase();
    if (half === 'pm' && h < 12) h += 12;
    if (half === 'am' && h === 12) h = 0;
    if (!half && !clock[2] && h <= 12) h = null; // "3 ET" alone isn't a clock time
    if (h != null && (h > 23 || mi > 59)) h = null;
    if (h != null) zone = ZONES[clock[4].toLowerCase()];
  }
  if (!day && h == null) return null;
  let at;
  if (day) {
    const base = dayParts(time, zone);
    let y = day.y || base.y;
    at = moment(y, day.mo, day.d, h ?? 12, mi, zone);
    if (!day.y && at < time - 60 * 864e5) { y += 1; at = moment(y, day.mo, day.d, h ?? 12, mi, zone); } // "January 3" in a December story
  } else {
    const base = dayParts(time, zone); // a clock time alone: the story's own day there, or the next if that's long past
    at = moment(base.y, base.mo, base.d, h, mi, zone);
    if (at < time - 3 * 3600e3) at += 864e5;
  }
  if (!Number.isFinite(at) || at < time - 2 * 864e5 || at > time + 200 * 864e5) return null;
  return { at, time: h != null };
}

// ---------- what an article's own page says about itself ----------
// One read of the article (when its feed gave no words): its description and its tags, from the meta tags most sites
// fill in for link previews. Nothing else on the page is kept.
export function pageFacts(html, decodeText) {
  const head = typeof html === 'string' ? html.slice(0, 400_000) : '';
  const metas = [...head.matchAll(/<meta\b[^>]*>/gi)].map((m) => m[0]);
  const val = (tag, name) => { const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag); return m ? (m[1] ?? m[2] ?? '') : ''; };
  const named = (re) => metas.filter((t) => re.test(val(t, 'property') || val(t, 'name'))).map((t) => decodeText(val(t, 'content'))).filter(Boolean);
  const description = named(/^(?:og:description|twitter:description|description)$/i)[0] || '';
  const tags = [...named(/^(?:article:tag)$/i), ...named(/^(?:parsely-tags|news_keywords|keywords)$/i).flatMap((k) => k.split(','))]
    .map((t) => t.trim()).filter((t) => t && t.length <= 60);
  return { description, tags: [...new Set(tags)].slice(0, 20) };
}
