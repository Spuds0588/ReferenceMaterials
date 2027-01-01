#!/usr/bin/env node
/*
  Collects GitHub traffic and public repo stats for every public repo owned by
  OWNER and merges them into traffic/data/history.json.

  GitHub only keeps 14 days of traffic. This script keeps the history.

  Usage:
    TRAFFIC_PAT=github_pat_... node traffic/collect.mjs

  Token: fine-grained PAT with "Administration: read-only" on the public repos.
*/

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OWNER = process.env.GITHUB_OWNER || 'Spuds0588';
const TOKEN = process.env.TRAFFIC_PAT || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';
const API = 'https://api.github.com';
const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), 'data');
const OUT = join(DATA_DIR, 'history.json');
const MAX_DAYS = 730;

if (!TOKEN) {
  console.error('Missing token. Set TRAFFIC_PAT to a fine-grained PAT with "Administration: read-only" on your public repos.');
  process.exit(1);
}

async function gh(path) {
  const res = await fetch(`${API}${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'reference-repo-traffic-collector',
    },
  });
  if (res.status === 204) return null;
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { /* ignore */ }
  if (!res.ok) {
    const err = new Error(`${res.status} ${res.statusText} for ${path}${body && body.message ? `: ${body.message}` : ''}`);
    err.status = res.status;
    throw err;
  }
  return body;
}

function emptyHistory() {
  return {
    version: 1,
    owner: OWNER,
    updatedAt: null,
    repos: {},
    days: {},
    windows: {},
    snapshots: {},
    referrers: {},
    paths: {},
    referralDays: {},
  };
}

async function listPublicRepos() {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await gh(`/users/${OWNER}/repos?per_page=100&page=${page}&type=owner&sort=updated`);
    if (!Array.isArray(batch) || batch.length === 0) break;
    out.push(...batch.filter((r) => !r.private && !r.disabled));
    if (batch.length < 100) break;
  }
  return out;
}

let history;
try {
  history = JSON.parse(await readFile(OUT, 'utf8'));
} catch {
  history = emptyHistory();
}
history = { ...emptyHistory(), ...history, version: 1, owner: OWNER };
for (const key of ['repos', 'days', 'windows', 'snapshots', 'referrers', 'paths', 'referralDays']) {
  if (!history[key] || typeof history[key] !== 'object') history[key] = {};
}

function dayRecord(date, repo) {
  const day = (history.days[date] ||= {});
  return (day[repo] ||= { views: 0, clones: 0 });
}

function mergeDaily(repo, items, field) {
  for (const item of items || []) {
    const date = String(item && item.timestamp || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const rec = dayRecord(date, repo);
    rec[field] = Math.max(Number(rec[field]) || 0, Number(item.count) || 0);
    rec[`${field}Uniques`] = Math.max(Number(rec[`${field}Uniques`]) || 0, Number(item.uniques) || 0);
  }
}

const repos = await listPublicRepos();
console.log(`Found ${repos.length} public repos for ${OWNER}`);

const today = new Date().toISOString().slice(0, 10);
const warnings = [];
let trafficOk = 0;
let trafficDenied = 0;
const currentNames = new Set(repos.map((r) => r.name));

for (const repo of repos) {
  const name = repo.name;

  history.repos[name] = {
    name,
    fullName: repo.full_name,
    description: repo.description || '',
    htmlUrl: repo.html_url,
    homepage: repo.homepage || '',
    language: repo.language || '',
    topics: Array.isArray(repo.topics) ? repo.topics : [],
    archived: !!repo.archived,
    fork: !!repo.fork,
    createdAt: repo.created_at || null,
    pushedAt: repo.pushed_at || null,
  };

  (history.snapshots[today] ||= {})[name] = {
    stars: repo.stargazers_count || 0,
    forks: repo.forks_count || 0,
    watchers: repo.subscribers_count ?? repo.watchers_count ?? 0,
    openIssues: repo.open_issues_count || 0,
  };

  try {
    const [views, clones, referrers, paths] = await Promise.all([
      gh(`/repos/${OWNER}/${name}/traffic/views`),
      gh(`/repos/${OWNER}/${name}/traffic/clones`),
      gh(`/repos/${OWNER}/${name}/traffic/popular/referrers`),
      gh(`/repos/${OWNER}/${name}/traffic/popular/paths`),
    ]);

    mergeDaily(name, views && views.views, 'views');
    mergeDaily(name, clones && clones.clones, 'clones');

    history.windows[name] = {
      at: new Date().toISOString(),
      views: views && views.count != null ? views.count : 0,
      visitors: views && views.uniques != null ? views.uniques : 0,
      clones: clones && clones.count != null ? clones.count : 0,
      cloneVisitors: clones && clones.uniques != null ? clones.uniques : 0,
    };

    history.referrers[name] = (referrers || []).map((r) => ({
      referrer: r.referrer,
      count: Number(r.count) || 0,
      uniques: Number(r.uniques) || 0,
    }));

    history.paths[name] = (paths || []).map((p) => ({
      path: p.path,
      title: p.title || '',
      count: Number(p.count) || 0,
      uniques: Number(p.uniques) || 0,
    }));

    trafficOk++;
    console.log(`  ok  ${name}: ${history.windows[name].views} views, ${history.windows[name].clones} clones (14d)`);
  } catch (e) {
    if (e.status === 401) {
      console.error('GitHub rejected the token (401). Check TRAFFIC_PAT.');
      process.exit(1);
    }
    if (e.status === 403 || e.status === 404 || e.status === 422) {
      trafficDenied++;
      warnings.push(`${name}: ${e.message}`);
      console.warn(`  !   ${name}: traffic unavailable (${e.status})`);
    } else {
      throw e;
    }
  }
}

if (repos.length > 0 && trafficOk === 0) {
  console.error('No traffic data could be read for any repo.');
  console.error('The token needs "Administration: read-only" permission on your public repos.');
  for (const w of warnings) console.error(`  - ${w}`);
  process.exit(1);
}

// Drop data for repos that are no longer public.
for (const name of Object.keys(history.repos)) {
  if (!currentNames.has(name)) delete history.repos[name];
}
for (const key of ['windows', 'referrers', 'paths']) {
  for (const name of Object.keys(history[key])) {
    if (!currentNames.has(name)) delete history[key][name];
  }
}
for (const date of Object.keys(history.snapshots)) {
  for (const name of Object.keys(history.snapshots[date])) {
    if (!currentNames.has(name)) delete history.snapshots[date][name];
  }
}

// Keep one day of total referral counts per source across all repos.
const referralDay = {};
for (const list of Object.values(history.referrers)) {
  for (const r of list || []) {
    const name = String((r && r.referrer) || 'unknown');
    const rec = (referralDay[name] ||= { count: 0, uniques: 0 });
    rec.count += Number(r.count) || 0;
    rec.uniques += Number(r.uniques) || 0;
  }
}
history.referralDays[today] = referralDay;

// Keep roughly two years of daily history.
const cutoff = new Date(Date.now() - MAX_DAYS * 86400000).toISOString().slice(0, 10);
for (const date of Object.keys(history.days)) {
  if (date < cutoff) delete history.days[date];
}
for (const date of Object.keys(history.snapshots)) {
  if (date < cutoff) delete history.snapshots[date];
}
for (const date of Object.keys(history.referralDays)) {
  if (date < cutoff) delete history.referralDays[date];
}

history.updatedAt = new Date().toISOString();

await mkdir(DATA_DIR, { recursive: true });
await writeFile(OUT, `${JSON.stringify(history, null, 2)}\n`);
console.log(`Saved ${OUT} (${trafficOk} repos with traffic${warnings.length ? `, ${trafficDenied} skipped` : ''})`);
