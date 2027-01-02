// /links and /shop: fills the page from /assets/links.json (the one file agents edit). Every value goes in as text, never HTML.
// Until the file arrives the page shows shimmering placeholders; if it can't be read, the plain links in <noscript> stay.
(() => {
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const external = (url) => /^https?:\/\//.test(url);
  // Only plain https links and this site's own paths are ever linked.
  const safe = (url) => typeof url === "string" && (/^https:\/\//.test(url) || (url.startsWith("/") && !url.startsWith("//")));

  // A card with "track" says which of the two pages sent the visitor, so /side/ can pass it on to checkout.
  const page = location.pathname.startsWith("/shop") ? "muselabs-shop" : "muselabs-links";
  const tracked = (item) => {
    if (!item.track || external(item.url)) return item.url;
    const url = new URL(item.url, location.origin);
    url.searchParams.set("utm_source", page);
    return url.pathname + url.search + url.hash;
  };

  const thumb = (item) => {
    const box = el("span", "thumb");
    if (item.icon) {
      const img = el("img", item.pixel ? "pixel" : "");
      img.src = item.icon; img.alt = ""; img.width = 48; img.height = 48; img.loading = "lazy";
      box.append(img);
    } else if (item.emoji) {
      box.textContent = item.emoji;
    }
    return box;
  };

  const row = (item) => {
    const li = el("li");
    const a = el("a", "row" + (item.primary ? " primary" : ""));
    if (safe(item.url)) {
      a.href = item.url;
      if (external(item.url)) a.rel = "noopener";
    }
    const words = el("span", "words");
    words.append(el("span", "name", item.name), el("span", "blurb", item.blurb));
    a.append(thumb(item), words);
    if (item.chip) a.append(el("span", "chip", item.chip));
    li.append(a);
    return li;
  };

  const rows = (list) => { const ul = el("ul", "rows"); ul.setAttribute("role", "list"); ul.append(...list.map(row)); return ul; };

  const notifyLink = (email, what, label) => {
    const a = el("a", "notify", label);
    a.href = "mailto:" + email + "?subject=" + encodeURIComponent("Notify me: " + what) + "&body=" + encodeURIComponent("Send me a note when " + what + " is out.");
    return a;
  };

  const usesCards = (uses) => uses.slots.map((slot) => {
    const filled = safe(slot.url) && slot.name;
    const card = el(filled ? "a" : "div", "card" + (filled ? "" : " slot"));
    if (filled) {
      card.href = slot.url;
      card.rel = "sponsored noopener";
    }
    card.append(el("span", "emoji", slot.emoji || "✨"), el("span", "cat", slot.category), el("h3", "", filled ? slot.name : slot.title), el("p", "", slot.blurb));
    const foot = el("div", "foot");
    foot.append(el("span", filled ? "chip" : "chip dim", filled ? "Take a look" : "Link coming soon"));
    if (slot.affiliate && filled) foot.append(el("span", "badge", "Affiliate link"));
    card.append(foot);
    return card;
  });

  const shopCards = (shop, email) => shop.map((item) => {
    const live = item.status === "live" && safe(item.url);
    const card = el(live ? "a" : "div", "card shop" + (item.cover ? " has-cover" : ""));
    if (live) { card.href = tracked(item); if (external(item.url)) card.rel = "noopener"; }
    if (item.cover && safe(item.cover)) {
      const box = el("span", "cover");
      const img = el("img", item.pixel ? "pixel" : "");
      img.src = item.cover; img.alt = ""; img.loading = "lazy";
      box.append(img);
      card.append(box);
    }
    card.append(el("span", "emoji", item.emoji), el("h3", "", item.title), el("p", "", item.blurb));
    const foot = el("div", "foot");
    foot.append(el("span", live ? "chip" : "chip dim", live ? item.cta || "Get it" + (item.store ? " on " + item.store : "") : "Coming soon"));
    if (item.price) foot.append(el("span", "price", item.price));
    if (!live) foot.append(notifyLink(email, item.title, item.notify || "Tell me when it's here"));
    card.append(foot);
    return card;
  });

  const disclosure = (text) => { const p = el("p", "disclosure"); p.append(el("b", "", "Disclosure: "), document.createTextNode(text)); return p; };

  // Replace a placeholder block with the real thing; the new content eases in (links.css › .js-fill.ready).
  const fill = (id, build) => {
    const host = document.getElementById(id);
    if (!host) return;
    host.replaceChildren(...[].concat(build()));
    host.classList.add("ready");
    host.querySelectorAll(".row, .card").forEach((node, i) => { node.classList.add("rise"); node.style.setProperty("--i", i); });
  };

  fetch("/assets/links.json")
    .then((r) => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then((d) => {
      fill("featured", () => rows(d.featured));
      const shown = new Set(d.featured.map((f) => f.url));
      fill("apps", () => rows(d.apps.filter((a) => !shown.has(a.url))));
      fill("games", () => rows(d.games));
      fill("uses", () => { const c = el("div", "cards"); c.append(...usesCards(d.uses)); return [c, disclosure(d.uses.disclosure)]; });
      fill("shop", () => { const c = el("div", "cards"); c.append(...shopCards(d.shop, d.profile.email)); return c; });
      const line = document.getElementById("line");
      if (line) line.textContent = d.profile.line;
    })
    .catch(() => {
      // Couldn't read the data: drop the placeholders so the noscript-style fallback links show instead of shimmering forever.
      document.querySelectorAll(".js-fill").forEach((n) => { n.hidden = true; });
      const fb = document.getElementById("fallback");
      if (fb) fb.hidden = false;
    });
  // iPhone Safari only shows :active on a page that listens for touches.
  document.addEventListener("touchstart", () => {}, { passive: true });
})();
