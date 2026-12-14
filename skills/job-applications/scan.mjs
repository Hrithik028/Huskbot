#!/usr/bin/env node
import { createHash, sign } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const families = [
  ['Data', /\b(data (analyst|engineer|scientist|intern|graduate)|data (engineering|analytics|science) (intern|graduate)|analytics? (engineer|analyst)|bi (analyst|developer)|business intelligence (analyst|developer))\b/i],
  ['AI', /\b((ai|ml|machine learning|llm) (software )?(engineer|developer|analyst)|applied ai|forward[- ]deployed engineer|ai (intern|graduate)|software (engineer|developer)[\s(:,/–—-]+(?:(?:in|for)\s+)?(ai|ml|machine learning|llm))\b/i],
  ['Software', /\b(software (engineer|developer|intern|graduate)|software engineering (intern|graduate)|((full[- ]?stack|back[- ]?end|front[- ]?end|platform) (software )?(engineer|developer))|developer (intern|graduate))\b/i],
];
const senior = /\b(senior|sr\.?|staff|principal|lead|manager|director|head|architect|vp)\b/i;
const junior = /\b(junior|graduate|associate|entry[- ]level|intern(ship)?|early career|level (1|i))\b/i;
const city = /\b(sydney|melbourne|brisbane|nsw|victoria|queensland|vic|qld)\b/i;
const australia = /\b(australia|australian|au)\b/i;
const minimumExperience = /\b(\d{1,2})\s*(?:[-–]\s*\d{1,2})?\s*\+?\s*years?\s+(?:of\s+)?(?:(?:relevant|professional|commercial|industry|hands-on|practical|full[- ]time)\s+)*(?:experience|working|building)\b/gi;

export function cleanDescription(value = '') {
  const decode = (text) => text.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|nbsp|quot|apos);/gi, (match, entity) => {
    const code = entity.startsWith('#x') ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (entity.startsWith('#') && code > 0 && code < 0x110000) return String.fromCodePoint(code);
    return { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', apos: "'" }[entity] ?? match;
  });
  return decode(decode(String(value).slice(0, 250_000))
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(?:p|div|li|ul|h[1-6]|br)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' '))
    .replace(/[^\S\n]+/g, ' ').split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
}

export function canonicalUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    url.hostname = url.hostname.replace(/^www\./, '').replace(/^job-boards\.greenhouse\.io$/, 'boards.greenhouse.io');
    url.hash = '';
    url.pathname = url.pathname.replace(/\/apply\/?$|\/+$/g, '') || '/';
    for (const name of Array.from(url.searchParams.keys())) {
      if (/^(utm_.*|ref|source|trackingId|gh_src|embed|action)$/i.test(name)) url.searchParams.delete(name);
    }
    url.searchParams.sort();
    return url.href;
  } catch {
    return '';
  }
}

export function postingIdentity(value) {
  const url = canonicalUrl(value);
  if (!url) return '';
  const { hostname, pathname, searchParams } = new URL(url);
  const greenhouse = searchParams.get('gh_jid') ?? (hostname === 'boards.greenhouse.io' && pathname.match(/\/jobs\/(\d+)$/)?.[1]);
  if (/^\d+$/.test(greenhouse)) return `greenhouse:${greenhouse}`;
  if (hostname === 'jobs.ashbyhq.com' || hostname === 'jobs.lever.co') {
    const id = pathname.match(/\/([a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/i)?.[1];
    if (id) return `${hostname}:${id.toLowerCase()}`;
  }
  return '';
}

const normalize = (value) => String(value ?? '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
export const roleKey = (company, title) => `${normalize(company)}|${normalize(title)}`;

export async function jsonRequest(url, options = {}, fetcher = fetch) {
  const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(15_000), ...options });
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  return response.json();
}

export async function readBoard(board, fetcher = fetch) {
  const endpoints = {
    ashby: `https://api.ashbyhq.com/posting-api/job-board/${board.slug}`,
    greenhouse: `https://boards-api.greenhouse.io/v1/boards/${board.slug}/jobs?content=true`,
    lever: `https://api.lever.co/v0/postings/${board.slug}?mode=json`,
  };
  const data = await jsonRequest(endpoints[board.type], {}, fetcher);
  const postings = board.type === 'lever' ? data : data.jobs;
  if (!Array.isArray(postings)) throw Error('Unexpected job board response');
  return postings.filter((item) => item.isListed !== false).flatMap((item) => {
    const fields = {
      ashby: [item.title, [item.location, ...(item.secondaryLocations ?? []).map((x) => x.location)], item.applyUrl ?? item.jobUrl, item.descriptionPlain ?? item.descriptionHtml, item.publishedAt],
      greenhouse: [item.title, [item.location?.name], item.absolute_url, item.content, item.first_published],
      lever: [item.text, [item.categories?.location, ...(item.categories?.allLocations ?? [])], item.applyUrl ?? item.hostedUrl, [item.descriptionPlain ?? item.description, ...((item.lists ?? []).map((list) => list.content))].join('\n'), undefined],
    };
    const [title, locations, link, description, published] = fields[board.type];
    const url = canonicalUrl(link);
    if (!title?.trim() || !url) return [];
    const remote = item.isRemote === true || String(item.workplaceType).toLowerCase() === 'remote';
    if (remote && !locations.some((location) => /\bremote\b/i.test(location ?? ''))) locations.push('Remote');
    const key = createHash('sha256').update(url).digest('hex').slice(0, 16);
    const date = typeof published === 'string' && Number.isFinite(Date.parse(published)) ? published.slice(0, 10) : null;
    return [{ key, title: title.trim(), locations: locations.filter(Boolean).join(' / '), link, url, company: board.company, description: cleanDescription(description), published: date, reference: String(item.id ?? item.requisition_id ?? '') }];
  });
}

export function evaluate(job, evidence) {
  const subject = `${job.title} ${job.locations}`;
  if (!city.test(subject) && !(australia.test(subject) && /\bremote\b/i.test(subject))) return null;
  const family = families.find(([, pattern]) => pattern.test(job.title))?.[0];
  if (!family || senior.test(job.title) || /\bpitch us a role\b/i.test(job.title)) return null;
  const lines = job.description.split('\n');
  const experience = [...job.description.matchAll(minimumExperience)].filter((match) => {
    const prefix = job.description.slice(Math.max(0, match.index - 50), match.index);
    return !/\b(?:up to|less than|under|up to about)\s*$/i.test(prefix);
  });
  const years = Math.max(0, ...experience.map((match) => Number(match[1])));
  const requirements = lines.filter((line) => /\b(?:citizenship|citizens only|permanent residency|permanent residents?|visa sponsorship|work rights|security clearance|closing date|applications close|apply by|application deadline)\b/i.test(line)).slice(0, 5).map((line) => line.slice(0, 380));
  const explicitJunior = junior.test(job.title);
  if (years >= 4) return null;
  const content = ` ${normalize(job.title + ' ' + job.description)} `;
  const matches = evidence.map((item) => ({ ...item, hits: [...new Set(item.keywords)].filter((word) => content.includes(` ${normalize(word)} `)) }))
    .filter((item) => item.hits.length).sort((a, b) => b.hits.length - a.hits.length).slice(0, 3);
  const likelyJunior = explicitJunior || years === 1 || years === 2;
  const score = (likelyJunior ? 20 : 0) + (/\bsydney\b/i.test(subject) ? 5 : 0) + Math.min(12, new Set(matches.flatMap((item) => item.hits)).size) - (years === 3 ? 8 : 0);
  return { ...job, family, years, likelyJunior, score, matches, requirements };
}


export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else if (quoted || !field) quoted = !quoted;
      else throw Error('Unexpected quote in tracker CSV');
    } else if (!quoted && (char === ',' || char === '\n' || char === '\r')) {
      row.push(field);
      field = '';
      if (char !== ',') {
        rows.push(row);
        row = [];
        if (char === '\r' && text[i + 1] === '\n') i++;
      }
    } else field += char;
  }
  if (quoted) throw Error('Unclosed quote in tracker CSV');
  if (row.length || field) rows.push([...row, field]);
  return rows;
}

const asKey = (value) => String(value ?? '').trim().toLowerCase();

export function trackerIndex(rows) {
  const [headers = [], ...entries] = rows;
  const columns = headers.map(asKey);
  const [company, title, reference, link] = ['company', 'role title', 'job ref', 'apply url'].map((heading) => columns.indexOf(heading));
  if ([company, title, reference, link].includes(-1)) throw Error('Tracker needs Company, Role title, Job ref and Apply URL columns');
  const roles = new Set();
  const refs = new Set();
  const links = new Set();
  const postings = new Set();
  for (const row of entries) {
    if (row[company] && row[title]) roles.add(roleKey(row[company], row[title]));
    if (row[company] && row[reference]) refs.add(roleKey(row[company], row[reference]));
    const url = canonicalUrl(row[link]);
    if (url) links.add(url);
    const posting = postingIdentity(url);
    if (posting) postings.add(posting);
  }
  return { count: entries.filter((row) => row[company] || row[title] || row[link]).length, has: (job) =>
    links.has(job.url) || postings.has(postingIdentity(job.url)) || roles.has(roleKey(job.company, job.title)) || refs.has(roleKey(job.company, job.reference)) };
}

async function trackerToken(credentials, fetcher) {
  const tokenUrl = 'https://oauth2.googleapis.com/token';
  if (credentials.type !== 'service_account' || !credentials.client_email || !credentials.private_key) {
    throw Error('Tracker credential file must contain a Google service account key');
  }
  const base64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const issued = Math.floor(Date.now() / 1000);
  const claim = `${base64({ alg: 'RS256', typ: 'JWT' })}.${base64({
    iss: credentials.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', aud: tokenUrl, iat: issued, exp: issued + 3600,
  })}`;
  const signature = sign('RSA-SHA256', Buffer.from(claim), credentials.private_key).toString('base64url');
  const token = await jsonRequest(tokenUrl, {
    method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${claim}.${signature}` }),
  }, fetcher);
  if (!token.access_token) throw Error('Google did not return a tracker access token');
  return token.access_token;
}

export async function readTracker(tracker, directory, fetcher = fetch) {
  if (tracker.mode === 'csv') {
    return trackerIndex(parseCsv(await readFile(resolve(directory, tracker.file), 'utf8')));
  }
  const locator = String(tracker.spreadsheet ?? '').trim();
  const id = locator.match(/^([\w-]+)$/)?.[1]
    ?? locator.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)(?:[/?#]|$)/)?.[1];
  if (tracker.mode !== 'sheets' || !id) throw Error('Set tracker.spreadsheet to your existing Google Sheet URL or ID, or select CSV mode');
  const credentials = JSON.parse(await readFile(resolve(directory, tracker.file), 'utf8'));
  const token = await trackerToken(credentials, fetcher);
  const tab = String(tracker.tab ?? 'Applications').replace(/'/g, "''");
  const query = new URLSearchParams({ ranges: `'${tab}'!C:G`, fields: 'sheets(data(rowData(values(formattedValue,hyperlink))))' });
  const sheet = await jsonRequest(`https://sheets.googleapis.com/v4/spreadsheets/${id}?${query}`, {
    headers: { authorization: `Bearer ${token}` },
  }, fetcher);
  const rows = sheet.sheets?.[0]?.data?.[0]?.rowData;
  if (!Array.isArray(rows)) throw Error('Applications tracker range is unavailable');
  return trackerIndex(rows.map((row) => (row.values ?? []).map((cell, index) =>
    index === 4 ? cell.hyperlink ?? cell.formattedValue : cell.formattedValue)));
}

function checkConfig(config) {
  if (!Number.isInteger(config.maxRoles ?? 3) || (config.maxRoles ?? 3) < 1 || (config.maxRoles ?? 3) > 10) throw Error('maxRoles must be 1–10');
  if (config.tracker && (!['csv', 'sheets'].includes(config.tracker.mode) || !config.tracker.file)) throw Error('Set tracker mode (csv or sheets) and file');
  if (!Array.isArray(config.boards) || !config.boards.length || config.boards.length > 40 || config.boards.some((board) =>
    !['ashby', 'greenhouse', 'lever'].includes(board.type) || !/^[a-z0-9][a-z0-9._-]*$/i.test(board.slug) || !board.company?.trim())) {
    throw Error('Set 1–40 named Ashby, Greenhouse or Lever boards with valid slugs');
  }
  const evidence = config.evidence ?? [];
  if (!Array.isArray(evidence) || evidence.some((item) => !item.name?.trim() || !item.fact?.trim() ||
    !Array.isArray(item.keywords) || item.keywords.some((word) => typeof word !== 'string' || !word.trim()))) {
    throw Error('Evidence items need a name, fact and keywords array');
  }
  return { ...config, maxRoles: config.maxRoles ?? 3, evidence };
}

async function readState(path) {
  if (!existsSync(path)) return { seen: {}, dismissed: [] };
  const state = JSON.parse(await readFile(path, 'utf8'));
  return { seen: state.seen ?? {}, dismissed: state.dismissed ?? [] };
}

export async function scan(config, directory, state, today, fetcher = fetch) {
  const tracker = config.tracker ? await readTracker(config.tracker, directory, fetcher) : { count: 0, has: () => false };
  const boards = await Promise.allSettled(config.boards.map((board) => readBoard(board, fetcher)));
  const failures = boards.flatMap((board, i) => board.status === 'fulfilled' ? [] : [`${config.boards[i].company}: ${board.reason.cause?.code ?? board.reason.message}`]);
  const active = boards.flatMap((board) => board.status === 'fulfilled' ? board.value : []);
  const dismissed = new Set(state.dismissed);
  const distinct = new Map();
  for (const job of active) {
    if (tracker.has(job)) continue;
    const candidate = evaluate(job, config.evidence);
    if (!candidate) continue;
    state.seen[job.key] ??= today;
    if (dismissed.has(job.key)) continue;
    const key = roleKey(job.company, job.title);
    const current = distinct.get(key);
    if (!current || candidate.score > current.score) distinct.set(key, { ...candidate, firstSeen: state.seen[job.key] });
  }
  const ranked = [...distinct.values()].sort((a, b) => b.score - a.score || b.firstSeen.localeCompare(a.firstSeen) || a.title.localeCompare(b.title));
  const roles = ranked.slice(0, config.maxRoles).map(({ description: _description, url: _url, ...role }) => role);
  return { day: today, boardsRead: boards.length - failures.length, failures, listingsRead: active.length, trackerRows: tracker.count, matches: ranked.length, roles };
}

async function main(args) {
  const flag = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
  const configPath = resolve(flag('--config') ?? 'job-applications.json');
  const statePath = resolve(flag('--state') ?? `${dirname(configPath)}/job-applications-state.json`);
  const state = await readState(statePath);
  const dismiss = flag('--dismiss');
  if (dismiss) {
    state.dismissed = [...new Set([...state.dismissed, dismiss])];
    await writeFile(statePath, JSON.stringify(state, null, 2));
    console.log(JSON.stringify({ dismissed: dismiss }));
    return;
  }
  const config = checkConfig(JSON.parse(await readFile(configPath, 'utf8')));
  const result = await scan(config, dirname(configPath), state, new Date().toISOString().slice(0, 10));
  await writeFile(statePath, JSON.stringify(state, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
