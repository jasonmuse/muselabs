# 📻 Hub › Radio: how a tap reaches the radio

Hub › Radio (`muselabs.app/feed/#tab-radio`, `site/feed/radio.js`, routes in `feed-api/radio-panel.js`) never touches the radio itself. It reads one list and writes small request files in the feed's folder of the vault. The radio's own computer does each request at its next pass and writes the result back. This page is the contract between the two. The radio side is `scripts/radio/radio_panel.py` in the vault (muse-os), a step in the 2-minute song-list task on muse-pro, live since Dec 31, 2026 (see **The radio side** at the bottom).

## What the panel reads

`radio.json` next to the feed (`Notes/Muse Feed/radio.json`), written by the radio's 2-minute song-list task:

```json
{
  "at": "2026-12-30T21:58:00Z",
  "on_air":  [{ "id": "1a2b3c4d", "title": "Snow Day", "length": "1:19", "made": "mine" }],
  "off_air": [{ "id": "5e6f7a8b", "title": "Artist - Song", "length": "3:00", "made": "other", "why": "benched" }]
}
```

- `id` is the song's 8-character id from the song-list note (`%%id%%`), `title` the note's title ("Artist - Title" for other artists' songs), `length` m:ss.
- `made`: `mine` (🎹), `suno` (🤖 Suno, his), `dropped` (📁 dropped in), `other` (anything else).
- `why` (off air only): `mine` (his, off air), `removed` (he took it off), `benched` (other artists' songs, benched on purpose).
- Until this file exists the panel falls back to `Lists/Muse Radio songs.md` as it is on GitHub and says the list may be old.

## What the panel writes

One file per ask, `Notes/Muse Feed/radio/requests/<id>.json` (`<id>` is `YYYYMMDD-HHMMSS-xxxxxx`, UTC):

| kind | made by | fields |
|---|---|---|
| `add` (link) | a pasted link | `link`: the first https link in what he pasted (no IPs, no ports, no home-network names) |
| `add` (mp3) | an mp3 he picked | `file`: `{ name, size, parts, sha256, mine, wants? }`; the bytes are in `radio/uploads/<id>-<n>.part`, 4 MiB each (the last one shorter) |
| `remove` | a tap on a song on air | `song` (its id), `title` (from the list, never the page) |
| `restore` | Bring back on an off-air song | `song`, `title` |

Every file also has `at`, `from: "muselabs.app/feed"`, `state`, `note` and `updated`.

## States

`uploading` (an mp3 whose pieces are still coming; the API makes it `queued` when the last piece lands) → `queued` (ready for the radio's computer) → `working` → one of:

- `done`, with `note` saying what happened ("On air from the next song change." / "Off air. It's on the bench: bring it back any time.")
- `wanted`: a link that can't be ripped (YouTube, YouTube Music, Spotify, and anything else that isn't a file he has). `title` gets the song's name where the site says it without downloading anything (oEmbed). It waits on the panel's Wanted list; "Add the mp3" sends an mp3 with `file.wants` set to this request's id, and the add that lands closes it.
- `failed`, with one plain line why (not an mp3 it can read, a piece missing or the hash wrong, the song is no longer on the list).
- `cancelled`.

The radio side writes only `state`, `note`, `updated` and `title`, and only on requests that are `queued` or `working`. The API writes a request once (and an mp3's once more, when its last piece lands). Neither ever edits the other's fields.

## Rules for the radio side

- Never rip a YouTube, YouTube Music or Spotify link: those become `wanted`. Add only a file he has (an mp3 he uploaded, a direct link to an mp3 file) or a song that is already his.
- An mp3: join the pieces, check the size and `sha256`, check it really is audio (and how long), then put it in the songs folder the same way a file dropped there by hand goes in (write to a temporary name, then rename, so nothing ever plays half a file). `mine: true` marks it as his first (his songs are never re-levelled). A name already in the folder gets a number, never replaces a song.
- A remove unticks the song's row; a restore ticks it. The song-list sync does the moving (to the bench and back); nothing is ever deleted.
- The same song asked twice, or an add of a song that is already on air: `done` with a line that says so.
- When it can't run (the PC is off), requests just wait as `queued`; the panel says so after 10 minutes. Nothing is lost.
- Afterwards, remove the uploaded pieces of a finished request and requests older than 14 days that are finished, to keep the folder small.

## Limits (the API's)

An mp3 is at most 30 MB (8 pieces). One sign-in can make 40 adds and 150 removes or restores a day, 40 asks in any 10 minutes, and upload 300 MB a day; past that the API answers 429.

## The radio side (built Dec 31, 2026)

`scripts/radio/radio_panel.py` in the vault, run by `songs_sync.py` (the `Muse Radio - song list` task, every 2 minutes):

- **Each pass:** fetch main, read `radio/requests/`, do every `queued` (or `working`) ask, oldest first, for at most a minute; the rest wait for the next pass. Take off and bring back go through the sync's own tick path (the same as a tick in the note), so the bench, the never-empty air and the note all behave the same. A song whose id changed (a levelled copy has a new size) is found by its title.
- **Publishing:** the states and `radio.json` go up in one commit built on origin/main's tip with a throwaway index (the live vault's files and branch are never touched). A lost push race tries again on the new tip. Results wait in `songs\_panel-step.json` until main shows them, so a push that fails is published at the next pass and an add is never done twice.
- **`radio.json`** is written when the list changes and at least once an hour, so "list from" stays under an hour old while muse-pro is up.
- **An mp3:** the pieces joined, the size and `sha256` checked, ffprobe must say mp3 (5 s to 30 min) and ffmpeg must decode it start to end. The same bytes already on air: `done`, "It's already on air." The same bytes on the bench: that song comes back, no copy. Otherwise it gets a name used nowhere in the folder (on air, on the bench or in `_meta.json`), `mine` writes its `_meta.json` entry first, then a `.part` copy and a rename. An mp3 with `file.wants` closes that Wanted ask (`done`) when it lands.
- **A link:** YouTube, YouTube Music and Spotify go on Wanted with the name oEmbed gives (YouTube, Spotify, SoundCloud). A direct https link to an `.mp3` (Dropbox's `?dl=0` becomes `?dl=1`) is downloaded (30 MB at most, public addresses only) and goes in like an upload. Anything else goes on Wanted.
- **Tidying:** a finished ask's pieces come out in the same commit; finished asks older than 14 days are removed. Wanted asks stay until an mp3 closes them.
- **Off switch:** an empty `songs\_panel-step.off`.
- **Checked:** 18 tests on a scratch songs folder and a scratch git origin (all 120 radio tests pass); live on Dec 31, 00:51 to 00:56 ET, a take off and a bring back of one of his own songs went `queued` to `done` on main, and it was back on air (the note, `radio.json` and the radio's served playlist) four minutes after it left.
