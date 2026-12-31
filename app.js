"use strict";
/* Item Codex. Riot's Data Dragon has every item of the newest patch. This file picks the ones the chosen game mode sells,
   reads Riot's text, and searches, filters and sorts.
   1. Riot's data   2. the search   3. the cards   4. the page */

const RIOT = "https://ddragon.leagueoflegends.com";
let riot;                       // Riot's file of all items, and its patch
let items = [];                 // the chosen mode's, sorted by name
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
  riot = { patch, data, modes: new Map() };
  return patch;
}

/* A mode's items are read when it is first chosen, and kept. */
function useMode(name) {
  let found = riot.modes.get(name);
  if (!found) {
    const list = pickItems(riot.data, MODES[name]).map(([id, item]) => readItem(id, item, name)).sort((a, b) => a.name.localeCompare(b.name));
    // a recipe can name another mode's version of an item (Arena's Fimbulwinter names the rift's Winter's Approach)
    const named = new Map(list.map(item => [item.name, item.id])), listed = new Set(list.map(item => item.id));
    const here = id => listed.has(id) ? id : named.get(riot.data[id]?.name) ?? id;
    for (const item of list) [item.from, item.into] = [item.from.map(here), item.into.map(here)];
    for (const item of list) item.into = list.filter(other => other.from.includes(item.id) || item.into.includes(other.id));
    found = { list, ids: new Map(list.map(item => [item.id, item])) };
    riot.modes.set(name, found);
  }
  ({ list: items, ids: byId } = found);
}

/* Riot's file mixes all game modes, and only says which maps an item is on. That isn't what a shop sells: many items exist in
   several versions under their own ids, and ARAM has no Doran's items though Riot puts them on its map. So each mode has a rule
   of its own, checked against the game's shop lists of patch 16.24: CommunityDragon,
   latest/game/data/maps/shipping. A rule takes a sold item on its map; "own" starts the ids of the mode's own versions, which win
   over another item of the same name. */
const short = id => id.length <= 4;                                  // the long ids are other modes' own versions
const retro = id => id.startsWith("77");                             // the items as they were years ago
const GUARDIANS = ["2051", "3112", "3177", "3184"];
const DORANS = ["1054", "1055", "1056", "1086", "1120"];
const BOOT_UPGRADES = ["3168", "3170", "3171", "3172", "3173", "3174", "3175"];
const SUPPORT_ITEMS = ["3865", "3866", "3867", "3869", "3870", "3871", "3876", "3877"];
const CAPPA_JUICE = "2141";

const rift = id => short(id) && !GUARDIANS.includes(id) && id !== CAPPA_JUICE;
const MODES = {
  sr: { map: 11, takes: rift },
  aram: { map: 12, own: "12", takes: id => (short(id) || id === "126697") && ![...DORANS, "3363", "3039", "6032"].includes(id) },
  mayhem: { map: 12, own: "12", takes: id => !retro(id) && ![...DORANS, "3363", "223084"].includes(id) },
  arena: { map: 30, own: "22", takes: () => true },
  swiftplay: { map: 11, own: "32", takes: id => (short(id) || id.startsWith("32")) && ![...DORANS, ...BOOT_UPGRADES, CAPPA_JUICE].includes(id) },
  urf: { map: 11, takes: id => (rift(id) && !SUPPORT_ITEMS.includes(id)) || id === CAPPA_JUICE },
  classic: { map: 453, takes: id => retro(id) || ["2530", "3040", "3042", "3330", "3599", "3600"].includes(id) },
  "mayhem-classic": { map: 12, takes: id => retro(id) || id === "223084" || id === "3330" },
};

/* Sold, or what a sold item turns into (Manamune becomes Muramana). */
function pickItems(data, { map, own, takes }) {
  const worth = ([id, item]) => own && !short(id) && id.startsWith(own) ? Infinity : Object.values(item.maps).filter(Boolean).length;
  const picked = new Map();
  for (const entry of Object.entries(data)) {
    const [id, item] = entry;
    const sold = item.inStore !== false || item.specialRecipe;
    if (!item.maps?.[map] || !item.name || !sold || !takes(id)) continue;
    const twin = picked.get(item.name);                             // the same name twice
    if (!twin || worth(entry) > worth(twin)) picked.set(item.name, entry);
  }
  return [...picked.values()];
}

/* The categories of an item come from its stats and from what its text says it does. Riot's own tags are too often wrong: they
   call Voltaic Cyclosword "Active". Several stats can go into one category. */
const CATEGORIES = {
  "Critical Strike Chance": ["Critical Strike"], "Critical Strike Damage": ["Critical Strike"], Lethality: ["Armor Penetration"],
  "Cooldown Reduction": ["Ability Haste"], "Adaptive Force": ["Adaptive Force", "Attack Damage", "Ability Power"],
  "Base Health Regen": ["Health Regen"], "Health Regen per 5 seconds": ["Health Regen"],
  "Base Mana Regen": ["Mana Regen"], "Mana Regen per 5 seconds": ["Mana Regen"], "Gold Per 10 Seconds": ["Gold Income"],
  "Movement Speed": ["Move Speed"], Lifesteal: ["Life Steal"], "Physical Vamp": ["Life Steal"], "Spell Vamp": ["Omnivamp"], Spellvamp: ["Omnivamp"],
};
const categoriesOf = stat => CATEGORIES[stat] ?? [stat];

/* A stat that a text gives: "Gain 30 Ultimate Ability Haste", "grants 10% Armor Penetration and Magic Penetration", "45 Move Speed".
   Not one it only counts with, or takes from others: "10% of your Attack Damage", "reduce the Attack Speed of nearby champions". */
const GIVEN = ["Ability Haste", "Cooldown Reduction", "Ability Power", "Attack Damage", "Adaptive Force", "Armor", "Magic Resist", "Attack Speed",
  "Armor Penetration", "Lethality", "Magic Penetration", "Critical Strike Chance", "Health", "Mana", "Base Health Regen", "Health Regen",
  "Base Mana Regen", "Mana Regen", "Life Steal", "Lifesteal", "Physical Vamp", "Omnivamp", "Spell Vamp", "Spellvamp", "Move Speed", "Movement Speed",
  "Tenacity", "Heal and Shield Power"].map(stat => {
  const words = `${stat}(?! (?:Regen|Penetration|damage))`, amount = "(?:#|[\\d.]+%?|your|and|or|,|of)", kind = "(?: (?:bonus|decaying|additional|Ultimate|Basic|max))*";
  return [stat, new RegExp(`^[\\d.]+%? ${words}|\\b(?:gain|grant|increas(?!ed to)|enhanc|boost|random amounts)[^.]*?${amount}${kind},? ${words}`, "i")];
});
const NOT_YOURS = /minions? gain|super minion|grant berserk|% of your|can't gain mana|mana on-hit/i;

/* What else a text can say, sentence by sentence: [category, what has to be there, what must not be]. */
const SAID = [
  ["Armor Penetration", /ignore[^.]* armor|reduces? (the target's|their) armor|shreds[^.]* armor/i],
  ["Magic Penetration", /(ignore|shreds|reduces?|remove)[^.]* magic resist/i],
  ["Critical Strike", /attacks?[^.]* critically strikes? for/i],
  ["Ability Haste", /(ultimate|basic) haste/i],
  ["Health Regen", /\bregenerat(es?|ing)\b|(restor\w*[^.]*\bhealth\b|\bheals?\b)[^.]*(per second|every \d|over [\d.#]+ ?s)/i, /when a champion/i],
  ["Mana Regen", /(restor|regenerat|refund)[^.]*\bmana\b|grants?[^.]*(?<!max |bonus |current )\bmana\b/i, /lethal damage/i],
  ["Move Speed", /steals[^.]* move speed|boosts[^.]* move speed/i],
  ["On-Hit", /\bon-?hit\b|(?<!champion )\bon hit\b|next attack is enhanced/i],
  ["Slow", /\bslow(s|ing)?\b/i, /effectiveness of slows|slowing effects|reduces the duration|removes? all|slowing or immobiliz|immobilizing or slowing/i],
  ["Tenacity", /reduces the duration of stun|removes? all (crowd|debuffs|stuns)|ignore the next time you are immobiliz/i],
  ["Vision", /\bwards?\b|\breveals?\b/i],
  ["Gold Income", /gold per 10|\b(grants?|gain|bank|get)\b[^.]*\bgold\b/i, /gold reward/i],
  ["Jungle", /\bsmite\b|damage dealt to monsters|damage to monsters on-hit/i],
];
const AURA = /burn nearby|of nearby (enem|champ)|nearby enem[^.]* take|per second to nearby|nearby enemies for [^.]* per second|nearby all(y|ies|ied)[^.]* gain|grants? nearby all|while near you|near your worthy|allies within/i;

function findCategories(raw, stats, effects) {
  const found = new Set(stats.flatMap(s => categoriesOf(s.name)));
  let active = false;
  for (const effect of effects) {
    if (!effect.text) { active = effect.active; continue; }         // (what it does is in the texts after it)
    const bare = effect.text.replace(/\((?!on-hit)(?:[^()]|\([^()]*\))*\)/gi, "#");                                  // "(20 + 30% bonus Armor)"
    for (const sentence of bare.split(/(?<=[.!]) /)) {
      if (!NOT_YOURS.test(sentence)) for (const [stat, given] of GIVEN) if (given.test(sentence)) categoriesOf(stat).forEach(c => found.add(c));
      for (const [category, said, not] of SAID) if (said.test(sentence) && !not?.test(sentence)) found.add(category);
      if (!active && AURA.test(sentence)) found.add("Aura");
    }
  }
  if (effects.some(e => e.active && e.name !== "Consume")) found.add("Active");

  // shelves of the shop: no text says these, so here Riot's word is needed
  const { tags = [], from = [], gold = {} } = raw, isBoots = item => item?.tags?.includes("Boots");
  if (isBoots(raw) || from.some(id => isBoots(riot.data?.[id]))) found.add("Boots");
  if (tags.includes("Trinket")) found.add("Trinket").add("Vision");
  if (tags.includes("Jungle")) found.add("Jungle");
  if (tags.includes("Lane") && !(gold.total > 1000)) found.add("Lane");
  if (raw.consumed || (tags.includes("Consumable") && !found.has("Vision"))) found.add("Consumable");      // (a Sightstone stays)
  return [...found];
}

/* Riot's own nicknames (ie, bork, qss) come with the data. These are common ones it lacks. */
const NICKNAMES = {
  "Berserker's Greaves": "zerks", "Boots of Swiftness": "swifties", "Death's Dance": "dd", "Edge of Night": "eon",
  "Essence Reaver": "er", "Iceborn Gauntlet": "ibg", "Lord Dominik's Regards": "ldr", "Mercury's Treads": "mercs",
  "Plated Steelcaps": "tabi", "Rod of Ages": "roa", "Sorcerer's Shoes": "sorcs",
};

function readItem(id, raw, mode) {
  const { description = "", plaintext = "", colloq = "", gold = {} } = raw;    // (should one ever be missing)
  const { stats, effects } = readText(fullText(id, description, mode));
  const item = {
    id, stats, effects,
    name: raw.name,
    summary: checkSummary(plaintext, stats, effects),
    icon: `${RIOT}/cdn/${riot.patch}/img/item/${id}.png`,
    price: gold.total,
    combine: raw.from ? gold.base : 0,
    sell: gold.sell,
    champion: raw.requiredChampion === "FiddleSticks" ? "Fiddlesticks" : raw.requiredChampion,
    categories: findCategories(raw, stats, effects),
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
   That becomes stats {name, value} and effects: {name, note, active} for a passive or active, {text} for what it does,
   {text, rule} for a side note. */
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
    if (text && !isNote) effects.push({ text, rule: line.startsWith("<rules>") });
  }
  return { stats, effects };
}

/* The text without markup. Where Riot's data misses a number ("for  seconds", "by %"), it gets a question mark. */
function plain(html) {
  return html.replace(/<[^>]+>/g, "").replace(/(\w) {2,}(?=\w)/g, "$1 ? ").replace(/(^|\s)%/g, "$1?%").replace(/\s+/g, " ").trim();
}

/* Riot's file leaves out many numbers, most cooldowns, and what differs from mode to mode. So what an item does comes from
   texts.js, which tools/texts.mjs writes from the game's own files. If Riot has changed the item's description since, Riot's
   newer text is shown instead. */
const GAME_TEXTS = typeof TEXTS === "undefined" ? { items: {} } : TEXTS;

function fullText(id, description, mode) {
  const [of, text, inMode] = GAME_TEXTS.items[id] ?? [];
  if (of !== fingerprint(description)) return description;
  const full = inMode?.[mode] ?? text;                              // (it has stats of its own where Riot's are missing)
  return full.startsWith("<stats>") ? full : (description.match(/.*<\/stats>/s)?.[0] ?? "") + full;
}

/* A short number for a text, to see if it is still the same (FNV-1a). */
function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(36);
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

function makeEffect({ text, rule, name, note, active }) {
  if (text) return make("p", `description-line${rule ? " side-note" : ""}`, text);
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
  if (item.sell) recipe.append(make("p", "sell-price", `Sells for ${item.sell}g.`));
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

const [search, mode, sort, category, count, grid, message, patchNote] =
  ["search", "mode", "sort", "category", "count", "items", "message", "patch"].map(id => document.getElementById(id));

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
  if (mode.value !== "sr") state.set("mode", mode.value);
  if (search.value.trim()) state.set("q", search.value.trim());
  if (sort.value !== "match") state.set("sort", sort.value);
  if (category.value) state.set("category", category.value);
  history[how](cardId, "", `${location.pathname}${String(state) && `?${state}`}`);
}
function restoreSearch() {
  search.value = new URLSearchParams(location.search).get("q") ?? "";
  restoreMenu(mode);
  restoreMenu(sort);
  restoreMenu(category);
}
function restoreMenu(menu) {
  menu.value = new URLSearchParams(location.search).get(menu.id) ?? menu.options[0].value;
  if (menu.selectedIndex < 0) menu.selectedIndex = 0;               // (something in the address that isn't in the menu)
}

/* The chosen mode's items, and the categories they have. */
function openMode() {
  useMode(mode.value);
  learnPhrases();
  const chosen = category.value;
  const categories = [...new Set(items.flatMap(item => item.categories))].sort();
  category.replaceChildren(category.options[0], ...categories.map(name => new Option(name)));
  category.value = categories.includes(chosen) ? chosen : "";
}

/* The mode played last is chosen again. An address that names a search says which mode it means, so it wins. */
function rememberMode() {
  try { localStorage.setItem("mode", mode.value); } catch {}          // (storage can be switched off)
}
function recallMode() {
  if (location.search) return;
  try { mode.value = localStorage.getItem("mode") ?? "sr"; } catch {}
  if (mode.selectedIndex < 0) mode.value = "sr";
  if (mode.value !== "sr") saveSearch("replaceState");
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
    const patch = await loadItems(), { patch: textPatch } = GAME_TEXTS;
    patchNote.textContent = `Items of patch ${patch}.${textPatch && textPatch !== patch ? ` Their effects are from patch ${textPatch}.` : ""}`;
  } catch (error) {
    console.error(error);
    const again = make("button", "again", "Try again");
    again.type = "button";
    again.addEventListener("click", start);
    message.replaceChildren("Couldn't load the items from Riot's server.", again);
    return;
  }
  openMode();
  restoreMenu(category);
  show();
}

for (const control of [search, mode, sort, category]) {
  control.addEventListener("input", () => {
    if (control === mode) {
      rememberMode();
      if (riot) openMode();
    }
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
  if (riot) {
    openMode();
    restoreMenu(category);                                          // (its menu has just been filled)
  }
  show();
  const card = byId.get(e.state)?.card;
  if (card?.isConnected) returnTo(card); else scrollTo(0, 0);
});

restoreSearch();
recallMode();
start();
