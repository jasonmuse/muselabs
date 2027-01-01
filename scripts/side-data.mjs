// /side/ sells 12 Fourthwall products (BEER or POOP, tee / crewneck / hoodie, black or white) from one page.
// Their prices, sizes, measurements and variant ids sit inside site/side/index.html. This reads them from the shop again.
//   node scripts/side-data.mjs           says whether the page still matches the shop (exit 1 when it doesn't)
//   node scripts/side-data.mjs --write   puts the shop's numbers into the page
// Run it after changing a price, a size or a product in Fourthwall. The 12 single-color products are Hidden in the shop on purpose:
// the page checks out through them, so don't archive them or make them Private.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SHOP = "https://muse-labs-shop.fourthwall.com";
const PAGE = join(dirname(fileURLToPath(import.meta.url)), "..", "site", "side", "index.html");
const BLOCK = /(<script type="application\/json" id="side-data">)(.*?)(<\/script>)/s;

async function product(side, style, color) {
  const slug = `${side}-${style}${color === "white" ? "-white" : ""}`;
  const res = await fetch(`${SHOP}/products/${slug}`);
  if (!res.ok) throw new Error(`${slug}: the shop answered ${res.status}`);
  const html = await res.text();
  const facts = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map((m) => JSON.parse(m[1])).find((d) => d["@type"] === "Product");
  const guide = Object.fromEntries(JSON.parse(html.match(/<script data-size-guide="json">(.*?)<\/script>/s)[1]).map((g) => [g.label, g]));
  return facts.offers.map((o) => {
    const [shade, size] = o.name.split(", ");
    if (shade.toLowerCase() !== color || o.priceCurrency !== "USD") throw new Error(`${slug}: unexpected variant "${o.name}" in ${o.priceCurrency}`);
    if (!o.availability.endsWith("/InStock")) console.log(`note: ${slug} ${size} is not in stock`);
    return { id: o.url.split("variant=")[1], row: [size, Number(o.price), Number(guide[size].Width.in), Number(guide[size].Length.in)] };
  });
}

const data = { sizes: {}, ids: {} };
for (const style of ["tee", "crewneck", "hoodie"]) {
  for (const side of ["beer", "poop"]) {
    for (const color of ["black", "white"]) {
      const list = await product(side, style, color), rows = list.map((v) => v.row);
      data.sizes[style] ??= rows;
      if (JSON.stringify(data.sizes[style]) !== JSON.stringify(rows)) throw new Error(`${side} ${style} ${color} has its own sizes or prices: the page shows one list per style, so make them match in Fourthwall first`);
      data.ids[`${side}-${style}-${color}`] = list.map((v) => v.id);
    }
  }
}

const html = readFileSync(PAGE, "utf8"), fresh = JSON.stringify(data), now = html.match(BLOCK)[2], count = Object.values(data.ids).flat().length;
if (now === fresh) console.log(`ok: all ${count} sizes, prices and ids on /side/ match the shop`);
else if (process.argv.includes("--write")) { writeFileSync(PAGE, html.replace(BLOCK, (_, a, __, c) => a + fresh + c)); console.log(`wrote ${count} sizes, prices and ids into site/side/index.html`); }
else { console.log("DIFFERENT: /side/ doesn't match the shop any more. Run: node scripts/side-data.mjs --write"); process.exitCode = 1; }
