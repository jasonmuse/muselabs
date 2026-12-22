// 🏠 Home's live pull (Dec 20, 2026, Hub live pull Phase 2): the Home tab reads Notes/Muse Feed/home.json at
// request time through this route, the same cost shape as the Conductor route (conductor.js): one GraphQL blob
// call, an ETag, only the fields homeOf lets through. It is read when the tab opens and re-checked about every
// minute while it is open (a 304, so usually nothing comes back). Nothing here writes anything.
// The feed payload's `home` stays as a first-paint fallback only, and the page labels it with its own age.
// homeOf (the field filter) lives in index.js and is passed in, so this file does not import the 68 KB one back.
import { json, parseJSON } from './lib.js';

const HOME_QUERY = `query($owner: String!, $name: String!, $home: String!) {
  repository(owner: $owner, name: $name) {
    home: object(expression: $home) { ... on Blob { text } }
  }
}`;

export function makeHomeRoutes(h) {
  const { HttpError, needUser, apiBase, ghHeaders, vaultTrouble, digest, place, branch, homeOf } = h;

  async function getHome(ctx) {
    await needUser(ctx);
    const where = place(ctx.env);
    if (!where) throw new HttpError(503, 'setup', 'the feed’s data home is not set');
    const r = await fetch(`${apiBase(ctx.env)}/graphql`, {
      method: 'POST',
      headers: ghHeaders(ctx.env.FEED_GITHUB_TOKEN, { 'content-type': 'application/json' }),
      body: JSON.stringify({ query: HOME_QUERY, variables: { owner: where.owner, name: where.repo, home: `${branch}:${[...where.dir, 'home.json'].join('/')}` } }),
    });
    if (!r.ok) throw vaultTrouble(r.status, 'home');
    const j = parseJSON(await r.text()) || {};
    const repo = j.data && j.data.repository;
    if (!repo) throw new HttpError(503, 'vault_key', 'the vault key can’t see the feed’s repo');
    const text = repo.home && typeof repo.home.text === 'string' ? repo.home.text : null;
    const out = { home: text ? homeOf(parseJSON(text)) : null };
    const etag = `W/"${await digest(JSON.stringify(out))}"`;
    if (ctx.request.headers.get('if-none-match') === etag) return json(null, 304, { etag });
    return json(out, 200, { etag });
  }

  return { 'GET home': getHome };
}
