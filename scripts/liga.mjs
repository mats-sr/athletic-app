// Fetches the league pages of rlp-tennis.de (nuLiga portal of the Tennisverband Rheinland-Pfalz)
// for the groups in liga-config.json and writes liga.json next to the app.
// Runs in a GitHub Action, because the app in the browser may not fetch another site (CORS).
// Reports of finished matches are fetched once and kept; the group page is read every run.
import { readFile, writeFile } from 'node:fs/promises';

const BASE = 'https://www.rlp-tennis.de';
const cfg = JSON.parse(await readFile('liga-config.json', 'utf8'));
let old = {}; try { old = JSON.parse(await readFile('liga.json', 'utf8')) } catch { }
const oldReports = new Map(); for (const g of old.groups || []) for (const [k, v] of Object.entries(g.reports || {})) oldReports.set(k, v);

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(path) {
  const url = path.startsWith('http') ? path : BASE + path;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'athletic-app liga import (personal use, 1x daily)' } });
      if (r.ok) { await sleep(700); return await r.text() }
      if (r.status === 404) throw new Error('404 ' + url);
    } catch (e) { if (e.cause) e.message += ' (' + (e.cause.code || e.cause.message) + ')'; if (i === 2 || /^404/.test(e.message)) throw e }
    await sleep(2000 * (i + 1));
  }
  throw new Error('failed ' + url);
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', uuml: 'ü', ouml: 'ö', auml: 'ä', Uuml: 'Ü', Ouml: 'Ö', Auml: 'Ä', szlig: 'ß' };
const dec = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] ?? m));
const txt = s => dec(String(s).replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const cells = row => [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(m => m[1]);
const rows = tbl => [...tbl.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g)].map(m => ({ attr: m[1], html: m[2] }));
const table = (h, cls) => { const m = h.match(new RegExp(`<table[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>([\\s\\S]*?)</table>`)); return m ? m[1] : '' };
const pair = s => { const m = txt(s).match(/^(\d+):(\d+)$/); return m ? [+m[1], +m[2]] : null };
const teamId = s => (s.match(/\/m\/(\d+)\.html/) || [])[1] || null;
const lkNum = s => { const m = String(s).match(/LK\s*(\d{1,2}(?:[.,]\d)?)/); return m ? +m[1].replace(',', '.') : null };

function parseDate(s) { // "So, 3.5.2026 10:00"
  const m = txt(s).match(/(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const p = n => String(n).padStart(2, '0');
  return { date: `${m[3]}-${p(m[2])}-${p(m[1])}`, time: m[4] ? `${p(m[4])}:${m[5]}` : null };
}

function parseGroup(h) {
  const h1 = (h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1] || '';
  const season = txt((h1.match(/<small>([\s\S]*?)<\/small>/) || [])[1] || '');
  const name = txt(h1.replace(/<small>[\s\S]*?<\/small>/, ''));
  const tab = rows(table(h, 'group')).map(r => {
    const c = cells(r.html); if (c.length < 8) return null;
    return { rank: +txt(c[1]) || null, team: txt(c[2]), id: teamId(c[2]), href: (c[2].match(/href="([^"]+)"/) || [])[1] || null, meet: +txt(c[3]) || 0, pts: pair(c[4]), matches: pair(c[5]), sets: pair(c[6]), games: pair(c[7]), up: /arrow-up/.test(c[0]), down: /arrow-down/.test(c[0]) };
  }).filter(Boolean);
  const sched = rows(table(h, 'schedule')).map(r => {
    const c = cells(r.html); if (c.length < 6) return null;
    const d = parseDate(c[0]); if (!d) return null;
    const rep = (r.html.match(/spielbericht\/s\/(\d+)\.html/) || [])[1] || null;
    return { ...d, home: txt(c[1].replace(/<small>[\s\S]*?<\/small>/g, '')), homeId: teamId(c[1]), guest: txt(c[2].replace(/<small>[\s\S]*?<\/small>/g, '')), guestId: teamId(c[2]), wo: /w\.o\./.test(c[1] + c[2]), matches: pair(c[3]), sets: pair(c[4]), games: pair(c[5]), report: rep };
  }).filter(Boolean);
  return { season, name, table: tab, schedule: sched };
}

function parseRoster(h) {
  const i = h.search(/<h3>\s*Spieler\s*<\/h3>/); if (i < 0) return [];
  const tb = (h.slice(i).match(/<tbody>([\s\S]*?)<\/tbody>/) || [])[1] || '';
  return rows(tb).map(r => { const c = cells(r.html); if (c.length < 7) return null; return { rank: +txt(c[0]) || null, lk: lkNum(txt(c[1]).replace(/^LK/, 'LK ')), name: txt(c[2]), single: pair(c[4]), double: pair(c[5]) } }).filter(Boolean);
}

function players(cell) {
  return cell.split(/<br\s*\/?>/).map(part => {
    if (/Quersumme/.test(part)) return null;
    const a = part.match(/<a\b[^>]*>([\s\S]*?)<\/a>/);
    let name = txt((a ? a[1] : part.replace(/<abbr[^>]*>[\s\S]*?<\/abbr>/g, '')).replace(/<small>\s*\([A-Z]{3}\)\s*<\/small>/, ''));
    name = name.replace(/\s*\(w\.o\.\)\s*/, '').trim();
    if (!name) return null;
    const pos = +txt((part.match(/title="Platzziffer">([^<]*)</) || [])[1] || '') || null;
    return { name, lk: lkNum(part), pos, unknown: !a };
  }).filter(Boolean);
}

function parseReport(h) {
  const res = { singles: [], doubles: [] };
  const t = table(h, 'match'); if (!t) return res;
  // split by section header
  const parts = t.split(/<th colspan="\d+">\s*(Einzel|Doppel)\s*<\/th>/);
  for (let i = 1; i < parts.length; i += 2) {
    const kind = parts[i] === 'Einzel' ? 'singles' : 'doubles';
    for (const r of rows(parts[i + 1])) {
      if (/class="sum"/.test(r.attr)) continue;
      const c = cells(r.html); if (c.length < 8) continue;
      const sets = [c[2], c[3], c[4]].map(pair).filter(Boolean);
      const m = pair(c[5]);
      const wo = /w\.o\./.test(c[0] + c[1]) || (sets.length && sets.every(s => s[0] + s[1] === 0));
      res[kind].push({ home: players(c[0]), guest: players(c[1]), sets: wo ? [] : sets, wo, win: m ? (m[0] > m[1] ? 'home' : m[1] > m[0] ? 'guest' : null) : null });
    }
  }
  return res;
}

const out = { updated: new Date().toISOString(), source: BASE, player: cfg.player || null, groups: [], errors: [] };
for (const g of cfg.groups || []) {
  try {
    const gid = (g.url.match(/\/g\/(\d+)\.html/) || [])[1];
    const grp = parseGroup(await get(g.url));
    const mine = grp.table.find(x => x.team === g.team) || grp.table.find(x => x.team.includes(g.team));
    const entry = { id: gid, url: g.url.startsWith('http') ? g.url : BASE + g.url, ...grp, team: mine?.team || g.team, teamId: mine?.id || null, roster: [], reports: {} };
    if (mine?.href) { try { entry.roster = parseRoster(await get(mine.href)) } catch (e) { out.errors.push('Kader: ' + e.message) } }
    for (const s of grp.schedule) {
      if (!s.report || !(s.homeId === entry.teamId || s.guestId === entry.teamId)) continue;
      const prev = oldReports.get(s.report);
      if (prev && (prev.singles?.length || prev.doubles?.length)) { entry.reports[s.report] = prev; continue }
      try { entry.reports[s.report] = parseReport(await get(`/liga/damen-herren/gruppe/spielbericht/s/${s.report}.html`)) } catch (e) { out.errors.push('Spielbericht ' + s.report + ': ' + e.message) }
    }
    out.groups.push(entry);
  } catch (e) {
    out.errors.push(g.url + ': ' + e.message);
    const prev = (old.groups || []).find(x => g.url.includes('/g/' + x.id + '.')); if (prev) out.groups.push(prev);
  }
}
// keep the file unchanged when only the timestamp would differ
const strip = o => JSON.stringify({ ...o, updated: 0 });
if (old.groups && strip(old) === strip(out)) { console.log('no changes'); process.exit(0) }
await writeFile('liga.json', JSON.stringify(out, null, 1) + '\n');
console.log(`liga.json: ${out.groups.length} groups, ${out.groups.reduce((s, g) => s + Object.keys(g.reports).length, 0)} reports, ${out.errors.length} errors`);
if (out.errors.length) console.log(out.errors.join('\n'));
