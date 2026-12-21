// Each chain: words[i]+words[i+1] (or the two as a phrase) is a word. null = hidden slot, answer in `a`.
const CHAINS = [
  ['FIRE','FLY','PAPER','WEIGHT'],['SUN','FLOWER','POT','HOLE'],['BOOK','MARK','DOWN','TOWN'],
  ['HAND','BAG','PIPE','LINE'],['SNOW','BALL','ROOM','MATE'],['DOOR','BELL','HOP','SCOTCH'],
  ['RAIN','BOW','TIE','DYE'],['BLUE','BIRD','HOUSE','PLANT'],['MOON','LIGHT','HOUSE','KEEPER'],
  ['SEA','SHELL','FISH','BOWL'],['PAN','CAKE','WALK','WAY']
];
const KEY = 'daisychain', TRIES = 4;
const chain = Daily.pick(CHAINS);
const slots = document.getElementById('slots'), msg = document.getElementById('msg'), btn = document.getElementById('check');
let tries = 0, done = false;
const inputs = [];
chain.forEach((w, i) => {
  const row = document.createElement('div'); row.className = 'g-slot';
  if (i === 0 || i === chain.length - 1) { row.innerHTML = '<div class="fixed"></div>'; row.firstChild.textContent = w; }
  else {
    const inp = document.createElement('input'); inp.maxLength = 12; inp.placeholder = '_ '.repeat(w.length).trim();
    inp.setAttribute('aria-label', 'Word ' + (i + 1) + ', ' + w.length + ' letters'); inp.autocomplete = 'off';
    inp.dataset.a = w; row.appendChild(inp); inputs.push(inp);
  }
  slots.appendChild(row);
});
function finish(win) {
  done = true; btn.disabled = true; inputs.forEach(i => { i.value = i.dataset.a; i.disabled = true; i.classList.add('ok'); });
  msg.className = 'g-msg' + (win ? ' win' : '');
  msg.textContent = win ? 'Chained! ' + chain.join(' → ') : 'Out of tries. The chain: ' + chain.join(' → ');
  Daily.save(KEY, { done: true, win });
}
btn.addEventListener('click', () => {
  if (done) return;
  tries++; let right = 0;
  inputs.forEach(i => {
    const ok = Daily.norm(i.value) === Daily.norm(i.dataset.a);
    i.classList.toggle('ok', ok); if (ok) { right++; i.disabled = true; } else { i.classList.remove('bad'); void i.offsetWidth; i.classList.add('bad'); }
  });
  if (right === inputs.length) return finish(true);
  if (tries >= TRIES) return finish(false);
  msg.textContent = right + ' of ' + inputs.length + ' right. ' + (TRIES - tries) + ' tries left.';
});
inputs.forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') btn.click(); }));
const s = Daily.saved(KEY); if (s && s.done) finish(s.win);
