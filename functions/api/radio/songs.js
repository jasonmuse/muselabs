// muselabs.app/api/radio/songs: Muse Radio's on-air song list, public, for muselabs.app/radio/songs/.
// The code is feed-api/radio.js (tests in feed-api/test/radio.test.mjs).
import { radioSongs } from '../../../feed-api/radio.js';

// `later` lets Cloudflare keep its copy of the list once the answer has gone out.
export const onRequest = (context) => radioSongs(context.request, context.env, { later: (work) => context.waitUntil(work) });
