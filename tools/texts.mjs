/* Writes texts.js: what every item does, in the words of the game's own tooltips, with the numbers worked out for each mode.
   Riot's public file leaves many of them out. GitHub runs this by itself every 6 hours
   (.github/workflows/item-texts.yml). To run it here, from the project folder:  node tools/texts.mjs
   It downloads about 60 MB from Riot and CommunityDragon. What it can't work out is listed at the end; add --all to read every text.
   Last, it compares the page's items with the LoL Wiki and lists where the two disagree. Nothing of the wiki goes into the page. */

import { readFileSync, writeFileSync } from "node:fs";
import vm from "node:vm";

const DDRAGON = "https://ddragon.leagueoflegends.com";
const COMMUNITY = "https://raw.communitydragon.org";

async function getJSON(address) {
  const answer = await fetch(address);
  if (!answer.ok) throw new Error(`${address} answered ${answer.status}`);
  return answer.json();
}

/* The page's own rules for which items there are, and how it recognizes a text that Riot has changed since. */
const app = readFileSync(new URL("../app.js", import.meta.url), "utf8").split("/* ------------------------------------------------ 2.")[0];
const context = vm.createContext({});
vm.runInContext(`${app}; this.page = { MODES, pickItems, fingerprint }`, context);
const { MODES, pickItems, fingerprint } = context.page;

const [patch] = await getJSON(`${DDRAGON}/api/versions.json`);
const game = `${COMMUNITY}/${patch.split(".").slice(0, 2).join(".")}/game`;             // the files of that same patch
const folder = await fetch(`${game}/`);
await folder.text();
if (folder.status === 404) {                                        // (right after a patch; a later run finds them)
  console.log(`CommunityDragon doesn't have the files of patch ${patch} yet, so texts.js is left as it was.`);
  await new Promise(done => setTimeout(done, 300));                 // (Node on Windows crashes when it ends during a connection)
  process.exit();
}
console.log(`Patch ${patch}, downloading...`);
const [{ data }, bin, shared, companions, { entries: strings }] = await Promise.all([
  getJSON(`${DDRAGON}/cdn/${patch}/data/en_US/item.json`),
  getJSON(`${game}/items.cdtb.bin.json`),
  getJSON(`${game}/shared.cdtb.bin.json`),                          // Smite
  getJSON(`${game}/data/characters/sru_jungle_companions/sru_jungle_companions.bin.json`),
  getJSON(`${game}/en_us/data/menu/en_us/lol.stringtable.json`),
]);

/* What the game calls the page's modes. An item can have other values in a mode. */
const GAME_MODES = {
  sr: "CLASSIC", aram: "ARAM", mayhem: "KIWI", arena: "CHERRY", swiftplay: "SWIFTPLAY", urf: "URF", classic: "JADE", "mayhem-classic": "KIWI_JADE",
};

/* ---------------------------------------------- working a value out */

/* The game files often name things by a hash of the name (FNV-1a of the lower-case name). */
function hash(name) {
  if (name.startsWith("{")) return name;
  let h = 0x811c9dc5;
  for (const letter of name.toLowerCase()) h = Math.imul(h ^ letter.charCodeAt(0), 0x01000193) >>> 0;
  return `{${h.toString(16).padStart(8, "0")}}`;
}
const byHash = entries => new Map(entries.map(([name, value]) => [hash(name), value]));

const STATS = {
  0: "AP", 1: "Armor", 2: "AD", 4: "Attack Speed", 6: "Magic Resist", 7: "Move Speed", 8: "Critical Strike Chance", 9: "Critical Strike Damage",
  11: "Ability Haste", 12: "HP", 29: "Lethality", 34: "Heal and Shield Power",
};                                                                  // (a value of any other stat is reported, not guessed)
const IN_PERCENT = /Attack Speed|Critical|Shield Power/;            // these are percentages themselves
const PART = { 1: "base ", 2: "bonus " };

/* A value is a sum of terms: {"": [20, 20]} is 20, {"bonus AD": [0.1, 0.1]} is 10% bonus AD, [100, 300] grows with level.
   null: it can't be told, for instance when it depends on something that happens during a game. */
function add(...values) {
  if (values.includes(null)) return null;
  const sum = {};
  for (const value of values) {
    for (const [key, [low, high]] of Object.entries(value)) sum[key] = [(sum[key]?.[0] ?? 0) + low, (sum[key]?.[1] ?? 0) + high];
  }
  return sum;
}
const times = (value, factor) => value && factor !== null ? Object.fromEntries(Object.entries(value).map(([k, [l, h]]) => [k, [l * factor, h * factor]])) : null;
const constant = (low, high = low) => ({ "": [low, high] });
const term = (number, label) => number === null || label === undefined ? null : { [label]: [number, number] };
const single = value => value && Object.keys(value).join() === "" && value[""][0] === value[""][1] ? value[""][0] : null;

/* An item or a spell, as {values, calculations, effects}, all found by the hash of their name. */
function openItem(id, mode) {
  const entry = bin[`Items/${id}`] ?? {};
  const change = Object.entries(entry.DataValuesModeOverride ?? {}).find(([name]) => hash(name) === hash(GAME_MODES[mode]))?.[1];
  const values = [...(entry.mDataValues ?? []), ...(change?.DataValues ?? [])].map(v => [v.mName, v.mValue ?? 0]);
  // stats are fields of the item itself: mFlatHPPoolMod, percentBaseMPRegenMod
  const stats = Object.entries(entry).filter(([, v]) => typeof v === "number").map(([name, v]) => [name.replace(/^m(?=[A-Z])/, ""), v]);
  const cooldown = spells.get(hash(entry.spellName ?? ""))?.cooldownTime?.[0];
  return {
    values: byHash([...stats, ...(cooldown ? [["Cooldown", cooldown]] : []), ...values]),
    calculations: byHash(Object.entries(entry.mItemCalculations ?? {})), effects: entry.mEffectAmount ?? [],
    splits: byHash(Object.entries(entry.StringCalculations ?? {})),
  };
}

const spells = new Map([shared, companions, bin].flatMap(Object.values).filter(e => e?.__type === "SpellObject" && e.mSpell)
  .map(e => [hash(e.ObjectName ?? e.mScriptName ?? ""), e.mSpell]));

function openSpell(name) {
  const spell = spells.get(hash(name));
  return spell && {
    values: byHash((spell.DataValues ?? []).map(v => [v.name, v.values?.[1] ?? 0])),
    calculations: byHash(Object.entries(spell.mSpellCalculations ?? {})), effects: (spell.mEffectAmount ?? []).map(e => e.value?.[1] ?? 0),
  };
}

function part(owner, p) {
  const data = p.mDataValue === undefined ? null : owner.values.get(hash(p.mDataValue)) ?? null;
  const stat = STATS[p.mStat ?? 0] && `${PART[p.mStatFormula] ?? (p.mStat === 12 ? "max " : "")}${STATS[p.mStat ?? 0]}`;
  switch (p.__type) {
    case "NumberCalculationPart": return constant(p.mNumber ?? 0);
    case "NamedDataValueCalculationPart": return data === null ? null : constant(data);
    case "EffectValueCalculationPart": return constant(owner.effects[p.mEffectIndex - 1] ?? 0);
    case "StatByCoefficientCalculationPart": return term(p.mCoefficient ?? 0, stat);
    case "StatByNamedDataValueCalculationPart": return term(data, stat);
    case "StatBySubPartCalculationPart": return term(single(part(owner, p.mSubpart)), stat);
    case "AbilityResourceByCoefficientCalculationPart": return term(p.mCoefficient ?? 0, `${PART[p.mStatFormula] ?? "max "}Mana`);
    case "{2b25a73a}": return term(owner.values.get(hash(p.DataValue ?? "")) ?? null, "max Mana");
    case "BuffCounterByCoefficientCalculationPart": return term(p.mCoefficient ?? 0, "per stack");
    case "BuffCounterByNamedDataValueCalculationPart": return term(data, "per stack");
    case "ByCharLevelInterpolationCalculationPart": return constant(p.mStartValue ?? 0, p.mEndValue ?? 0);
    case "ByCharLevelBreakpointsCalculationPart": {                                   // level by level, up to 18
      let total = p.mLevel1Value ?? 0, step = p.mInitialBonusPerLevel ?? 0;
      for (let level = 2; level <= 18; level++) {
        const here = p.mBreakpoints?.find(b => b.mLevel === level);
        if (here) step = here.mBonusPerLevelAtAndAfter ?? step;
        total += step + (here?.mAdditionalBonusAtThisLevel ?? 0);
      }
      return constant(p.mLevel1Value ?? 0, total);
    }
    case "SumOfSubPartsCalculationPart": return add(...p.mSubparts.map(sub => part(owner, sub)));
    case "ProductOfSubPartsCalculationPart": {
      const [a, b] = [part(owner, p.mPart1), part(owner, p.mPart2)];
      return single(a) !== null ? times(b, single(a)) : times(a, single(b));
    }
    default: return null;
  }
}

/* {melee, ranged, percent: the game shows it as a percentage} */
function calculate(owner, calc) {
  if (!calc) return null;
  if (calc.__type === "GameCalculationModified") {
    const inner = calculate(owner, owner.calculations.get(hash(calc.mModifiedGameCalculation)));
    const factor = single(part(owner, calc.mMultiplier));
    return inner && { ...inner, melee: times(inner.melee, factor), ranged: times(inner.ranged, factor) };
  }
  if (calc.__type === "GameCalculationConditional") {
    if (calc.mConditionalCalculationRequirements?.__type !== "IsRangedCastRequirement") return null;
    const near = calculate(owner, owner.calculations.get(hash(calc.mDefaultGameCalculation)));
    const far = calculate(owner, owner.calculations.get(hash(calc.mConditionalGameCalculation)));
    return near && far && { ...near, ranged: far.melee };
  }
  if (!calc.mFormulaParts) return null;
  const factor = calc.mMultiplier ? single(part(owner, calc.mMultiplier)) : 1;
  const melee = times(add(...calc.mFormulaParts.map(p => part(owner, p))), factor);
  const ranged = calc.mRangedMultiplier ? times(melee, single(part(owner, calc.mRangedMultiplier))) : melee;
  return melee && ranged && { melee, ranged, percent: calc.mDisplayAsPercent };
}

/* "Name", "Name*100", "Effect2Amount" or "spell.SummonerSmite:PetDPS" */
function resolve(item, placeholder) {
  const [, spell, name, factor = 1] = placeholder.match(/^(?:spell\.(\w+):)?([\w{}]+)(?:\*(-?[\d.]+))?$/) ?? [];
  const owner = spell ? openSpell(spell) : item, key = name && hash(name);
  if (!key || !owner) return null;
  const effect = owner.effects[name.match(/^Effect(\d+)Amount$/i)?.[1] - 1], none = /^(Flat|Percent)\w+Mod$/.test(name) ? 0 : undefined;
  const plain = owner.values.get(key) ?? effect ?? none;            // (a stat the item doesn't have is not in the file)
  const split = owner.splits?.get(key);                             // a value for melee and one for ranged: "@BuffDurationMelee@"
  let value = null;
  if (split) value = pair(item, ...[split.MeleeResult, split.RangedResult].map(v => v?.match(/^@([^@]+)@%?$/)?.[1]));
  else if (owner.calculations.has(key)) value = calculate(owner, owner.calculations.get(key));
  else if (plain !== undefined) value = { melee: constant(plain), ranged: constant(plain) };
  return value && { ...value, melee: times(value.melee, +factor), ranged: times(value.ranged, +factor) };
}

function pair(item, nearName, farName) {
  const [near, far] = [nearName, farName].map(name => name ? resolve(item, name) : null);
  return near && far && { ...near, ranged: far.ranged };
}

/* ---------------------------------------------- writing it */

const number = n => String(+n.toFixed(Math.abs(n) >= 100 ? 0 : Math.abs(n) >= 10 ? 1 : 2));

/* percentFollows: the text itself has a % sign after the value */
function write(value, shownAsPercent, percentFollows) {
  const percent = shownAsPercent || percentFollows, scale = shownAsPercent ? 100 : 1;
  const terms = Object.entries(value).filter(([, [low, high]]) => low || high).map(([label, [low, high]]) => {
    // a share of a stat: "10% bonus AD"; where the result itself is a percentage: "0.5% per 100 bonus Mana"
    if (IN_PERCENT.test(label)) return `${number(low * scale / 100)}${percent ? "%" : ""} per 1% ${label}`;
    const share = label && label !== "per stack", factor = share ? (percent ? scale * 100 : 100) : scale;
    const [from, to] = [number(low * factor), number(high * factor)], sign = percent || share ? "%" : "";
    return `${from === to ? from : `${from}–${to}`}${sign}${share && percent ? " per 100" : ""}${label && ` ${label}`}${from === to ? "" : " by level"}`;
  });
  return terms.join(" + ") || `0${percent ? "%" : ""}`;
}

/* 20, or (melee 20 / ranged 10), or (75% base AD + 10% AP) */
function writeBoth({ melee, ranged, percent }, percentFollows) {
  const [near, far] = [melee, ranged].map(v => write(v, percent, percentFollows));
  const text = near === far ? near : `melee ${near} / ranged ${far}`;
  return text.includes(" ") ? `(${text})` : text;
}

/* ---------------------------------------------- the game's tooltips */

const UNKNOWN = "\u0002";                                           // stands where a value can't be told

/* Texts whose name the file only has as a hash. */
const UNNAMED = { jade_grievouswounds_rule: "{26f20304a5}" };

/* {{ Other_Text }} is another text of the game. The ones that split melee and ranged become one value here. */
function expand(text, item) {
  return text.replace(/\{\{\s*(.*?)\s*\}\}/g, (_, name) => {
    const [, perc, letter = ""] = name.match(/^Item_Melee_Ranged_Split(_Perc)?(?:_Dynamic)?(?:_([BCD]))?$/i) ?? [];
    if (/^Item_Melee_Ranged_Split/i.test(name)) return perc ? "@|MeleeValue*100|RangedValue*100@%" : `@|MeleeItemCalcValue${letter}|RangedItemCalcValue${letter}@`;
    const found = strings[name.toLowerCase()] ?? strings[UNNAMED[name.toLowerCase()]];
    return found === undefined ? UNKNOWN : expand(found, item);
  });
}

const ICONS = { meleeActive: "melee ", meleeInactive: "melee ", rangedActive: "ranged ", rangedInactive: "ranged ", scaleLevel: "level" };

function fill(text, item) {
  return expand(text, item).replace(/%i:(\w+)%/g, (_, icon) => ICONS[icon] ?? "").replace(/@([^@]+)@( ?%)?/g, (_, name, sign) => {
    const value = name.startsWith("|") ? pair(item, ...name.slice(1).split("|")) : resolve(item, name);
    return value ? writeBoth(value, !!sign) : UNKNOWN + (sign ?? "");
  });
}

/* Riot's markup, down to what the page reads: <passive> and <active> around a name, <rules> around a side note, one per line.
   "Cooldown" and other notes stay behind the name: <passive>Spellblade</passive> (1.5s) */
function tidy(line) {
  return line.replace(/<[^>]+>/g, "").replaceAll("&nbsp;", " ").replace(/Item performance differs for melee .*? users\.?|\(\s*\)/g, "").replace(/\s*\([^()]*\u0002[^()]*\)/g, "")      // (a number only the running game knows)
    .replace(/\s+/g, " ").replace(/ ([.,;:%])/g, "$1").replace(/\( /g, "(").replace(/(?<!\.)([.!?])\.$/, "$1")
    .replace(/\b(melee|ranged) (?=\1\b)/gi, "").replace(/\b(gain) \+ ?/gi, "$1 ")                       // (an icon in front of the same word)
    .replace(/\(?([\d.]+)(?: - |–)([\d.]+)(?: by level\))? \(ally level\)/g, "($1–$2 by ally level)").replace(/ by level\)s\b/g, "s by level)").replace(/\(\(([^()]*)\) Cooldown\)/g, "($1 Cooldown)")
    .replace(/ for \d{5,} seconds/, "").trim();                     // (Riot's "25000 seconds" is: until it is used)
}

function effectLines(html) {
  const lines = [];
  const rules = html.replaceAll("<active>Active -</active>", "").replace(/Active - Consume|Click to Consume/g, "Consume").replace(/<(rules|jadeRules)>(.*?)<\/\1>/gs, (_, tag, inside) => inside.split("<br>").map(l => `<br><rules>${l}<br>`).join(""));
  for (const raw of rules.replace(/<\/?(section|li)>/g, "<br>").split("<br>")) {
    const [, tag, title, after] = raw.match(/^\s*<(passive|active|jadeUnique)>(.*?)<\/\1>(.*)$/s) ?? [];
    const name = title && tidy(title), rest = tag && tidy(after), last = lines.at(-1);
    const named = tag === "active" && last?.kind === "active" && /^active$/i.test(last.name);            // "ACTIVE", then its real name
    if (name && (named || /:$/.test(name) || /^($|\(|\d+s$)/.test(rest))) {
      const kind = tag === "active" || /^(active|consume|unique toggle)/i.test(name) ? "active" : "passive", [, note, text] = rest.match(/^(\(.*?\)(?: per \w+)?|\d+s$)?(?: Cooldown$)?\s*(.*)$/);
      const head = { kind, name: name.replace(/( -|:)$/, ""), note: note?.replace(/^\d+s$/, "($&)") ?? "" };
      if (named) lines.splice(-1, 1, { ...head, note: head.note || last.note });
      else lines.push(head);
      if (text) lines.push({ text });
    } else if (/\w/.test(tidy(raw))) lines.push({ text: tidy(raw), rule: raw.startsWith("<rules>") });
  }
  return lines;
}

const writeLines = lines => lines.map(({ kind, name, note, text, rule }) =>
  kind ? `<${kind}>${name}</${kind}>${note && ` ${note}`}` : rule ? `<rules>${text}</rules>` : text).join("<br>");

/* Where the game's tooltip names no number, though the item's data has it. Checked by hand: [its words, with the value]. */
const SMITE = ["deal reduced damage and <status>Slow</status> them", "deal @spell.SummonerSmite:FirstPVPDamage@ true damage and <status>Slow</status> them by @spell.SummonerSmite:SmiteSlowAmount*100@% for @spell.SummonerSmite:SmiteSlowDuration@ seconds"];
const ADDED = {
  1101: SMITE, 1102: SMITE, 1103: SMITE,
  222526: ["@BonusHSPCalc@", "@BonusHSPCalc@%"],                    // (it adds up to a percentage)
  223074: ["deal physical damage", "deal {{ Item_Melee_Ranged_Split }} physical damage"],
  223102: ["<passive>Annul</passive>", "<passive>Annul</passive> {{ Item_Cooldown }}"],
  224646: ["applies <passive>Squall</passive> to them", "applies <passive>Squall</passive> to them and grants @ProcMoveSpeedAmount*100@% Move Speed for @ProcMoveSpeedDuration@ seconds"],
  443058: ["Block Chance, scaling with your Armor up", "Block Chance: @{7d38e7d6}@, up"],
  443059: ["by a percentage, scaling with your <scaleMR>Magic Resist</scaleMR> up", "by @{d6e744d1}@, up"],
};

const STAT_LINE = /^<(attention|ornnBonus)>(\s*(?:[\d.]+%?|.*\u0002.*|.*per stack.*)\s*)<\/\1>(.*)$/s;
const doubts = [];

/* What the shop says about an item in a mode: {stats, text} */
function describe(id, mode) {
  const item = openItem(id, mode), tooltip = strings[`generatedtip_item_${id}_tooltipshopextended`] ?? "";
  let inside = (tooltip.match(/<mainText>(.*?)<\/mainText>/s)?.[1] ?? "").replace(/<flavorText>.*?<\/flavorText>/gs, "");
  const [words, withValue] = ADDED[id] ?? [];
  if (words && !inside.includes(words)) doubts.push(`${id} ${data[id].name} (${mode}): ADDED doesn't fit its tooltip any more`);
  if (words) inside = inside.replace(words, () => withValue);
  const stats = [], random = [], rest = [];
  for (const line of fill(inside, item).replace(/<\/?section>/g, "<br>").split("<br>")) {
    const [, , value, name] = line.trim().match(STAT_LINE) ?? [];
    if (!name) rest.push(line);
    else if (value.includes(UNKNOWN) || value.includes("per stack")) random.push(tidy(name));
    else stats.push(`${tidy(value)} ${tidy(name).replace(/\.$/, "")}`);
  }
  let lines = effectLines(rest.join("<br>")).filter(({ text, rule }) => !(rule && text.includes(UNKNOWN)));
  if (random.length > 1) lines.unshift({ text: `Random amounts of ${random.join(", ")}.` });
  const unique = tidy(tooltip.match(/<subtitleRight>(.*?)<\/subtitleRight>/s)?.[1] ?? "");
  if (unique) lines.push({ text: unique, rule: true });
  const text = writeLines(lines);
  if (text.includes(UNKNOWN)) doubts.push(`${id} ${data[id].name} (${mode}): ${tidy(text)}`);
  return { stats, text: text.replaceAll(UNKNOWN, "?") };
}

/* ---------------------------------------------- all items of all modes */

const statsOfRiot = id => (data[id].description.match(/<stats>(.*?)<\/stats>/s)?.[1] ?? "").split("<br>").map(tidy).filter(Boolean);
const soldIn = new Map();
for (const [mode, rule] of Object.entries(MODES)) for (const [id] of pickItems(data, rule)) soldIn.set(id, [...(soldIn.get(id) ?? []), mode]);

const rows = [], corrected = [];
for (const [id, modes] of [...soldIn].sort(([a], [b]) => a - b)) {
  const texts = modes.map(mode => {
    const { stats, text } = describe(id, mode), riots = statsOfRiot(id);
    if (stats.join() === riots.join()) return text;                 // (the page takes the stats from Riot's file)
    if (mode === modes[0]) corrected.push(`${id} ${data[id].name}: ${riots.join(", ") || "none"} → ${stats.join(", ") || "none"}`);
    return `<stats>${stats.join("<br>")}</stats>${text}`;
  });
  if (!texts.some(Boolean)) continue;                               // only stats
  const other = Object.fromEntries(modes.map((mode, i) => [mode, texts[i]]).filter(([, text]) => text !== texts[0]));
  rows.push(`  "${id}": ${JSON.stringify([fingerprint(data[id].description), texts[0], ...(Object.keys(other).length ? [other] : [])])},`);
  if (process.argv.includes("--all")) {
    console.log(`\n${id} ${data[id].name} (${modes.join(", ")})\n  ${texts[0].replaceAll("<br>", "\n  ")}`);
    for (const [mode, text] of Object.entries(other)) console.log(`  --- ${mode}: ${text.split("<br>").filter(l => !texts[0].split("<br>").includes(l)).join("\n      ")}`);
  }
}

if (rows.length < 300) throw new Error(`Only ${rows.length} items have a text, so texts.js is left as it was. Have the game's files changed their shape?`);
writeFileSync(new URL("../texts.js", import.meta.url), `"use strict";
/* Written by tools/texts.mjs, don't edit. What each item does, from the game's own tooltips: [fingerprint of the description in
   Riot's public file, text, texts of modes where it differs]. */
const TEXTS = { patch: "${patch}", items: {
${rows.join("\n")}
} };
`);
if (corrected.length) console.log(`\nStats that Riot's public file has wrong:\n${corrected.join("\n")}`);
if (doubts.length) console.log(`\nTo look at ("?" is a value that can't be told):\n${doubts.join("\n")}`);
console.log(`\nWrote texts.js: ${rows.length} items.`);

/* ---------------------------------------------- a second opinion */

/* The wiki is kept by hand, so either side can be the wrong one: each line is something to look at, not a mistake by itself. */
const WIKI = "https://wiki.leagueoflegends.com/en-us/Module:ItemData/data?action=raw";
const WIKI_STATS = {
  ad: "Attack Damage", ap: "Ability Power", hp: "Health", armor: "Armor", mr: "Magic Resist", ah: "Ability Haste", lethality: "Lethality",
  as: "Attack Speed", crit: "Critical Strike Chance", mana: "Mana", lifesteal: "Life Steal", omnivamp: "Omnivamp", tenacity: "Tenacity",
};

/* The page's items as a visitor gets them, by id. */
function pageItems() {
  const read = name => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
  const page = vm.createContext({ data, patch });
  vm.runInContext(`${read("texts.js")}; ${read("app.js").split("/* ------------------------------------------------ 3.")[0]};
    riot = { patch, data, modes: new Map() };
    this.all = Object.keys(MODES).flatMap(mode => { useMode(mode); return items; });`, page);
  const byId = new Map();
  for (const item of page.all) if (!byId.has(item.id)) byId.set(item.id, item);
  return byId;
}

const allTexts = new Map(rows.map(row => [row.match(/\d+/)[0], row]));                                      // (a cooldown can differ by mode)

function compare(wiki, ours) {
  const differ = [];
  let compared = 0;
  for (const entry of wiki.replaceAll("\r", "").split(/\n(?=(?: {4}|\t)\[")/)) {                          // (one item each)
    const item = ours.get(entry.match(/\["id"\]\s*=\s*"?(\d+)/)?.[1]);
    if (!item) continue;
    compared++;
    const say = (what, here, there) => differ.push(`${item.id} ${item.name}: ${what} ${here}, wiki ${there}`);
    const price = Number(entry.match(/\["buy"\]\s*=\s*(\d+)/)?.[1]);
    if (price && price !== item.price) say("price", item.price, price);
    const statLines = entry.match(/\["stats"\]\s*=\s*\{(.*?)\n\s*\}/s)?.[1] ?? "";
    for (const [key, name] of Object.entries(WIKI_STATS)) {
      const there = Number(statLines.match(new RegExp(`\\["${key}"\\]\\s*=\\s*"?([\\d.]+)`))?.[1] ?? 0);
      const here = parseFloat(item.stats.find(s => s.name === name)?.value ?? 0);
      if (here !== there) say(name, here || "none", there || "none");
    }
    const yesNo = found => found ? "yes" : "no", uses = /\["(act\d?|consume)"\]\s*=/.test(entry);
    const usable = item.effects.some(e => e.active);
    if (usable !== uses) say("active", yesNo(usable), yesNo(uses));
    // (only this way round: the wiki also says it of items whose text doesn't, like Doran's Shield)
    if (item.categories.includes("On-Hit") && !/on-?hit/i.test(entry)) say("On-Hit", "yes", "no");
    const inAllModes = allTexts.get(item.id) ?? "", numbers = (inAllModes.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    for (const [, seconds] of entry.matchAll(/\["cd"\]\s*=\s*"?([\d.]+)/g)) if (!numbers.includes(Number(seconds))) say("cooldown", "not in the text", `${seconds}s`);
  }
  return { compared, differ };
}

try {
  const answer = await fetch(WIKI);
  if (!answer.ok) throw new Error(`it answered ${answer.status}`);
  const { compared, differ } = compare(await answer.text(), pageItems());
  if (compared < 150) throw new Error(`only ${compared} items recognized. Has its data changed its shape?`);
  console.log(`\nCompared ${compared} items with the LoL Wiki, ${differ.length} differences:\n${differ.join("\n")}`);
} catch (error) {
  console.log(`\nNot compared with the LoL Wiki: ${error.message}`);     // (texts.js is written either way)
}
