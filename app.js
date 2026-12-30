"use strict";
/* Item Codex. Riot's Data Dragon has every item of the newest patch. This file picks the ones of a normal Summoner's Rift
   game, reads Riot's text, and searches, filters and sorts.
   1. Riot's data   2. the search   3. the cards   4. the page */

const RIOT = "https://ddragon.leagueoflegends.com";
let items = [];                 // sorted by name
let byId = new Map();

/* ------------------------------------------------ 1. Riot's data */

async function getJSON(address) {
  const answer = await fetch(address);
  if (!answer.ok) throw new Error(`${address} answered ${answer.status}`);
  return answer.json();
}

async function loadItems() {
  const [patch] = await getJSON(`${RIOT}/api/versions.json`);
  const { data } = await getJSON(`${RIOT}/cdn/${patch}/data/en_US/item.json`);
  items = pickItems(data).map(([id, item]) => readItem(id, item, patch)).sort((a, b) => a.name.localeCompare(b.name));
  byId = new Map(items.map(item => [item.id, item]));
  for (const item of items) item.into = items.filter(other => other.from.includes(item.id) || item.into.includes(other.id));
  return patch;
}

/* The file mixes all game modes. An item of a normal game has a short id (the long ones are other modes' own versions, at other
   prices) and is sold, or is what a sold item turns into (Manamune becomes Muramana). */
const OTHER_MODES = ["2051", "3112", "3177", "3184", "2141"];        // these pass all that: four Guardian's items and Cappa Juice

function pickItems(data) {
  const mapsOf = item => Object.values(item.maps ?? {}).filter(Boolean).length;
  const picked = new Map();
  for (const [id, item] of Object.entries(data)) {
    const sold = item.inStore !== false || item.specialRecipe;
    if (id.length > 4 || !item.maps?.[11] || !item.name || !sold || OTHER_MODES.includes(id)) continue;
    const twin = picked.get(item.name)?.[1];                        // the same name twice: the normal one is on more maps
    if (!twin || mapsOf(item) > mapsOf(twin)) picked.set(item.name, [id, item]);
  }
  return [...picked.values()];
}

/* Riot's tags and stats, in the words of the Category menu. Some mean the same. The others only need spaces: "AttackSpeed". */
const CATEGORIES = {
  Damage: "Attack Damage", SpellDamage: "Ability Power", SpellBlock: "Magic Resist", CooldownReduction: "Ability Haste",
  NonbootsMovement: "Move Speed", SpellVamp: "Omnivamp", OnHit: "On-Hit", GoldPer: "Gold Income", Stealth: "Vision",
  "Critical Strike Chance": "Critical Strike", "Critical Strike Damage": "Critical Strike", Lethality: "Armor Penetration",
  "Base Health Regen": "Health Regen", "Base Mana Regen": "Mana Regen", "Gold Per 10 Seconds": "Gold Income",
};
const inWords = tag => CATEGORIES[tag] ?? tag.replace(/([a-z])([A-Z])/g, "$1 $2");

/* Riot's own nicknames (ie, bork, qss) come with the data. These are common ones it lacks. */
const NICKNAMES = {
  "Berserker's Greaves": "zerks", "Boots of Swiftness": "swifties", "Death's Dance": "dd", "Edge of Night": "eon",
  "Essence Reaver": "er", "Iceborn Gauntlet": "ibg", "Lord Dominik's Regards": "ldr", "Mercury's Treads": "mercs",
  "Plated Steelcaps": "tabi", "Rod of Ages": "roa", "Sorcerer's Shoes": "sorcs",
};

function readItem(id, raw, patch) {
  const { description = "", plaintext = "", colloq = "", tags = [], gold = {} } = raw;    // (should one ever be missing)
  const { stats, effects } = readText(description);
  const usable = effects.some(e => e.active && e.name !== "Consume");
  const allTags = [...tags, ...stats.map(s => s.name), ...(usable ? ["Active"] : [])];    // (Riot forgets some tags)
  const item = {
    id, stats, effects,
    name: raw.name,
    summary: checkSummary(plaintext, stats, effects),
    icon: `${RIOT}/cdn/${patch}/img/item/${id}.png`,
    price: gold.total,
    combine: raw.from ? gold.base : 0,
    champion: raw.requiredChampion === "FiddleSticks" ? "Fiddlesticks" : raw.requiredChampion,
    categories: [...new Set(allTags.map(inWords))],
    from: raw.from ?? (raw.specialRecipe ? [String(raw.specialRecipe)] : []),
    into: raw.into ?? [],
  };
  // (Riot also gives "lethality" as a nickname, even to items that have none)
  const nicknames = [...colloq.split(";"), NICKNAMES[item.name] ?? ""].map(simple).filter(n => n && n !== "lethality");
  const name = simple(item.name), kinds = [...stats.map(s => s.name), ...item.categories].map(simple);
  const text = [item.summary, ...stats.map(s => `${s.value} ${s.name}`), ...effects.map(e => e.text ?? e.name)].map(simple);
  item.exactly = new Set([name, ...nicknames, ...kinds]);
  item.levels = [[name, name.replaceAll(" ", ""), ...nicknames], kinds, text].map(part => ` ${part.join(" / ")} `);
  return item;
}

/* Riot writes: <stats>36 Attack Damage<br>…</stats><br><passive>Spellblade</passive><br>After using an Ability, …
   That becomes stats {name, value} and effects: {name, note, active} for a passive or active, {text} for what it does. */
function readText(description) {
  const [statText, effectText] = description.includes("</stats>") ? description.split("</stats>") : ["", description];
  const stats = [], effects = [];
  for (const line of statText.split("<br>").map(plain).filter(Boolean)) {
    const [, value, name] = line.match(/^([\d.]+%?) (.+)$/) ?? [];
    if (name) stats.push({ name, value }); else effects.push({ text: line });
  }
  const lines = effectText.replaceAll("<li>", "<br>• ").replace(/([.!?]) ?<active>/g, "$1<br><active>").split("<br>");
  for (const line of lines) {
    const [, kind, title, after] = line.match(/^\s*<(active|passive)>(.*?)<\/\1>(.*)$/) ?? [];
    const text = plain(kind ? after : line), isNote = kind && text.startsWith("(");                      // "(2 charges)"
    if (kind) {
      const last = effects.at(-1);
      if (last?.active && last.name === "ACTIVE") effects.pop();                                         // the real name follows
      effects.push({ name: plain(title).replace(/:$/, ""), note: isNote && !text.startsWith("(0s") ? text : "", active: kind === "active" });
    }
    if (text && !isNote) effects.push({ text });
  }
  return { stats, effects };
}

/* The text without markup. Where Riot's data misses a number ("for  seconds", "by %"), it gets a question mark. */
function plain(html) {
  return html.replace(/<[^>]+>/g, "").replace(/(\w) {2,}(?=\w)/g, "$1 ? ").replace(/(^|\s)%/g, "$1?%").replace(/\s+/g, " ").trim();
}

/* Riot's one-liners are often older than the item. Riot changes items, or gives the number of an old one to a new one: Terminus
   still has the line of Relic Shield. So a line that speaks of something the item doesn't have is left out. */
const TOPICS = [                                                    // [what a line speaks of, what the item then has to have]
  [/mana/], [/ability haste/], [/magic resist/], [/physical/], [/shield/], [/stealth/], [/immobiliz/], [/minion/], [/\ball(y|ies|ied)\b/],
  [/activate/, /active/], [/slow/, /slow|attack speed/], [/\bkill/, /kill|takedown/],
  [/tenacity|disabling|crowd control/, /tenacity|crowd control/], [/heal(?!th)|restor|regenerat/, /heal(?!th)|restor|regen|steal|vamp/],
];
const OUTDATED = [                                                  // and these, whose words don't give them away
  "Defer damage until later", "Attack Damage when Health is low", "cool down faster", "Upgrades to stopwatch", "by a flat amount",
  "regeneration upon being damaged", "other Energized effects", "claw your way back", "can steal Move Speed",
];

function checkSummary(line, stats, effects) {
  const summary = line.replace("Cooldown Reduction", "Ability Haste");                                   // its name of today
  const has = [...stats.map(s => s.name), ...effects.map(e => e.text ?? `${e.active ? "active" : ""} ${e.name}`)].join(" ").toLowerCase();
  const fits = TOPICS.every(([said, needed = said]) => !said.test(summary.toLowerCase()) || needed.test(has));
  return fits && !OUTDATED.some(words => line.includes(words)) ? summary : "";
}

/* ------------------------------------------------ 2. the search */

/* Lower case, no apostrophes. Health is written hp, so that "heal" doesn't find everything with health. */
function simple(text) {
  return text.toLowerCase().replace(/['’.]/g, "").replace(/[^a-z0-9%]+/g, " ").replace(/\bhealth?\b/g, "hp").trim();
}

/* What players type, and what to look for. Words that belong together stay together: "attack speed" is not "attack" and "speed". */
const MEANS = {
  ad: "attack damage", ap: "ability power", as: "attack speed", ah: "ability haste", cdr: "ability haste", "cooldown reduction": "ability haste",
  mr: "magic resist", "magic resistance": "magic resist", ms: "move speed", "movement speed": "move speed",
  "armor pen": "armor penetration", "magic pen": "magic penetration", "crit damage": "critical strike damage",
  lifesteal: "life steal", "spell vamp": "omnivamp", "hp regen": "hp regen", "mana regen": "mana regen",
  "on hit": "on hit", onhit: "on hit", "spell shield": "spell shield", barrier: "shield",
  grievous: "wounds", "grievous wounds": "wounds", antiheal: "wounds", "anti heal": "wounds", "healing reduction": "wounds",
};
const FILLER = ["and", "with", "of", "the", "item", "items"];
let phrases = [];               // all of the above and Riot's stat names, longest first

function learnPhrases() {
  const statNames = items.flatMap(item => item.stats.map(s => simple(s.name)));
  phrases = [...new Set([...Object.keys(MEANS), ...statNames])].sort((a, b) => b.length - a.length);
}

/* "magic pen boots" becomes ["magic penetration", "boots"] */
function understand(typed) {
  let rest = ` ${typed} `;
  const wanted = [];
  for (const phrase of phrases) {
    if (!rest.includes(` ${phrase} `)) continue;
    rest = rest.replace(` ${phrase} `, " ");
    wanted.push(MEANS[phrase] ?? phrase);
  }
  return [...wanted, ...rest.split(" ").filter(word => word && !FILLER.includes(word))];
}

/* 0: exactly that name, nickname, stat or category; 1: in the name; 2: in a stat or category; 3: in the text; -1: not found.
   Every word has to be there, each at the start of a word. */
function rank(item, typed, wanted) {
  if (item.exactly.has(typed) || item.exactly.has(wanted.join(" "))) return 0;
  let best = 0;
  for (const word of wanted) {
    const level = item.levels.findIndex(text => text.includes(` ${word}`));
    if (level < 0) return -1;
    best = Math.max(best, level);
  }
  return best + 1;
}

const amount = (item, stat) => parseFloat(item.stats.find(s => s.name === stat)?.value ?? 0);

function findItems(query, category, sort) {
  const typed = simple(query), wanted = understand(typed), ranks = new Map();
  const found = items.filter(item => {
    ranks.set(item, rank(item, typed, wanted));
    return ranks.get(item) >= 0 && (!category || item.categories.includes(category));
  });
  const orders = {                                                  // (what is equal stays sorted by name)
    match: (a, b) => ranks.get(a) - ranks.get(b),
    name: () => 0,
    "price-low": (a, b) => a.price - b.price,
    "price-high": (a, b) => b.price - a.price,
  };
  return found.sort(orders[sort] ?? ((a, b) => amount(b, sort) - amount(a, sort)));
}

/* ------------------------------------------------ 3. the cards */

function make(tag, className, ...content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...content);
  return element;
}

function makeIcon(item, className, size) {
  const icon = make("img", className);
  return Object.assign(icon, { loading: "lazy", decoding: "async", width: size, height: size, alt: "", src: item.icon });
}

const priceOf = item => item.price ? `${item.price}g` : "Free";

function makeCard(item) {
  const name = make("button", "item-name", item.name);
  name.type = "button";
  name.setAttribute("aria-expanded", "false");
  const coin = make("span", "", "💰");
  coin.setAttribute("aria-hidden", "true");
  const price = make("div", "item-gold", coin, priceOf(item) + (item.champion ? ` (${item.champion} only)` : ""));
  const card = make("article", "item-card", make("div", "item-header", makeIcon(item, "item-icon", 64), make("div", "item-info", make("h2", "", name), price)));
  if (item.stats.length) {
    card.append(make("div", "item-stats", ...item.stats.map(s => make("div", "stat", make("span", "stats-badge", `+${s.value}`), s.name))));
  }
  if (item.summary) card.append(make("p", "item-summary", item.summary));
  if (item.effects.length) card.append(make("div", "item-description", ...item.effects.map(makeEffect)));
  if (item.categories.length) card.append(make("div", "item-tags", ...item.categories.map(c => make("span", "tag", c))));
  card.dataset.id = item.id;
  return card;
}

function makeEffect({ text, name, note, active }) {
  if (text) return make("p", "description-line", text);
  const line = make("h3", "description-line effect-name");
  if (!active) line.append(name);
  else if (/^(active|consume)/i.test(name)) line.append(make("span", "active-label", name));
  else line.append(make("span", "active-label", "Active:"), ` ${name}`);
  if (note) line.append(` ${note}`);
  return line;
}

/* A click on a card shows what the item is built from and what it builds into; a click on one of those goes to that item. */
function toggleRecipe(card, open = !card.classList.contains("open")) {
  card.classList.toggle("open", open);
  card.querySelector(".item-name").setAttribute("aria-expanded", open);
  card.querySelector(".item-recipe")?.remove();
  if (open) card.append(makeRecipe(byId.get(card.dataset.id)));
}

function makeRecipe(item) {
  const row = (label, others, after = "") => make("div", "recipe-row", make("span", "filter-label", label), ...others.map(makeLink), after);
  const from = item.from.map(id => byId.get(id)).filter(Boolean);
  const recipe = make("div", "item-recipe");
  if (from.length) recipe.append(row("Built from:", from, item.combine ? `+ ${item.combine}g` : ""));
  if (item.into.length) recipe.append(row("Builds into:", item.into));
  if (!recipe.childElementCount) recipe.append("Doesn't build from or into other items.");
  return recipe;
}

function makeLink(item) {
  const link = make("button", "recipe-item", makeIcon(item, "", 36));
  link.type = "button";
  link.title = `${item.name}, ${priceOf(item)}`;
  link.setAttribute("aria-label", link.title);
  link.dataset.id = item.id;
  return link;
}

/* ------------------------------------------------ 4. the page */

const [search, sort, category, count, grid, message, patchNote] =
  ["search", "sort", "category", "count", "items", "message", "patch"].map(id => document.getElementById(id));

function show() {
  if (!items.length) return;                                        // still loading, or it failed
  const found = findItems(search.value, category.value, sort.value);
  grid.replaceChildren(...found.map(item => item.card ??= makeCard(item)));
  count.textContent = `Found ${found.length} item${found.length === 1 ? "" : "s"}`;
  message.textContent = found.length ? "" : `No items found matching your search${category.value ? ` in ${category.value}` : ""}.`;
}

/* The search is kept in the address, so that Back, refresh and a shared link all bring it back. */
let saving = 0;
function saveSearch(how, cardId = null) {
  clearTimeout(saving);
  const state = new URLSearchParams();
  if (search.value.trim()) state.set("q", search.value.trim());
  if (sort.value !== "match") state.set("sort", sort.value);
  if (category.value) state.set("category", category.value);
  history[how](cardId, "", `${location.pathname}${String(state) && `?${state}`}`);
}
function restoreSearch() {
  search.value = new URLSearchParams(location.search).get("q") ?? "";
  restoreMenu(sort);
  restoreMenu(category);
}
function restoreMenu(menu) {
  menu.value = new URLSearchParams(location.search).get(menu.id) ?? menu.options[0].value;
  if (menu.selectedIndex < 0) menu.selectedIndex = 0;               // (something in the address that isn't in the menu)
}

function goTo(id, fromId) {
  saveSearch("replaceState", fromId);                               // Back returns to the card it was clicked on
  search.value = byId.get(id).name;
  sort.value = "match";
  category.value = "";
  saveSearch("pushState");
  show();
  const { card } = byId.get(id);
  toggleRecipe(card, true);
  card.scrollIntoView({ block: "nearest" });
  card.querySelector(".item-name").focus({ preventScroll: true });
}

/* Back to the card a link was clicked on. The browser would go by the heights it guesses for the cards it skips, and end up
   somewhere else. So it stays out of it, and all cards are laid out for a moment. */
history.scrollRestoration = "manual";
function returnTo(card) {
  grid.classList.add("whole");
  card.scrollIntoView({ block: "center" });
  requestAnimationFrame(() => requestAnimationFrame(() => grid.classList.remove("whole")));
}

async function start() {
  message.textContent = "⚔️ Loading Items from the Rift...";
  try {
    patchNote.textContent = `Items of patch ${await loadItems()}.`;
  } catch (error) {
    console.error(error);
    const again = make("button", "again", "Try again");
    again.type = "button";
    again.addEventListener("click", start);
    message.replaceChildren("Couldn't load the items from Riot's server.", again);
    return;
  }
  learnPhrases();
  const categories = [...new Set(items.flatMap(item => item.categories))].sort();
  category.append(...categories.map(name => new Option(name)));
  restoreMenu(category);
  show();
}

for (const control of [search, sort, category]) {
  control.addEventListener("input", () => {
    show();
    clearTimeout(saving);
    saving = setTimeout(saveSearch, 400, "replaceState");           // (Safari allows only so many changes of the address)
  });
}
search.addEventListener("keydown", e => {
  if (e.key === "Enter" && matchMedia("(pointer: coarse)").matches) search.blur();                       // puts a phone's keyboard away
});
grid.addEventListener("click", e => {
  const link = e.target.closest(".recipe-item"), card = e.target.closest(".item-card"), selected = getSelection();
  if (link) goTo(link.dataset.id, card.dataset.id);
  else if (card && (selected.isCollapsed || !card.contains(selected.anchorNode))) toggleRecipe(card);    // (selecting text ends in a click too)
});
addEventListener("popstate", e => {
  restoreSearch();
  show();
  const card = byId.get(e.state)?.card;
  if (card?.isConnected) returnTo(card); else scrollTo(0, 0);
});

restoreSearch();
start();
