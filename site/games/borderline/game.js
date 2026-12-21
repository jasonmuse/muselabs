const KEY = 'borderline', MAX = 6;
const c = Daily.pick(COUNTRIES), [name, continent, capital, nb] = c;
// Each puzzle shuffles its neighbor reveal order the same way for everyone (seeded by day).
let seed = Daily.dayNumber();
const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const order = nb.slice().sort(() => rnd() - 0.5);
const clues = [
  () => continent + ' · touches ' + nb.length + ' ' + (nb.length === 1 ? 'country' : 'countries'),
  () => 'Neighbor: ' + order[0],
  () => 'Neighbors: ' + order.slice(0, Math.min(3, order.length)).join(', '),
  () => 'All neighbors: ' + nb.slice().sort().join(', '),
  () => 'Starts with “' + name[0] + '”, ' + name.length + ' letters',
  () => 'Capital: ' + capital
];
const $ = id => document.getElementById(id), list = $('clues'), wrong = $('wrong'), msg = $('msg'), input = $('guess'), form = $('form');
COUNTRIES.map(x => x[0]).sort().forEach(n => { const o = document.createElement('option'); o.value = n; $('names').appendChild(o); });
let guesses = [], done = false;
function render() {
  list.innerHTML = ''; wrong.innerHTML = '';
  clues.forEach((f, i) => { const li = document.createElement('li'); if (i <= guesses.length || done) li.textContent = f(); else { li.textContent = 'Clue ' + (i + 1) + ' unlocks after a wrong guess'; li.className = 'locked'; } list.appendChild(li); });
  guesses.forEach(g => { if (Daily.norm(g) !== Daily.norm(name)) { const li = document.createElement('li'); li.textContent = g; wrong.appendChild(li); } });
}
function end(win) {
  done = true; input.disabled = true; form.querySelector('button').disabled = true;
  msg.className = 'g-msg' + (win ? ' win' : '');
  msg.textContent = win ? 'It’s ' + name + '! ' + guesses.length + '/' + MAX : 'It was ' + name + '.';
  Daily.save(KEY, { guesses, done: true, win }); render();
}
form.addEventListener('submit', e => {
  e.preventDefault(); if (done) return;
  const g = input.value.trim(); if (!g) return;
  const known = COUNTRIES.find(x => Daily.norm(x[0]) === Daily.norm(g));
  if (!known) { msg.className = 'g-msg'; msg.textContent = 'Pick a country from the list.'; return; }
  if (guesses.some(x => Daily.norm(x) === Daily.norm(g))) { msg.textContent = 'Already guessed.'; return; }
  guesses.push(known[0]); input.value = '';
  if (Daily.norm(known[0]) === Daily.norm(name)) return end(true);
  if (guesses.length >= MAX) return end(false);
  msg.className = 'g-msg'; msg.textContent = (MAX - guesses.length) + ' guesses left.'; render();
});
const s = Daily.saved(KEY);
if (s) { guesses = s.guesses; s.done ? end(s.win) : render(); } else render();
