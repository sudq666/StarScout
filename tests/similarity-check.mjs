// Automated long-line overlap measurement for CLEAN_ROOM_REPORT.md.
// Reads source files only to hash/normalise lines; never prints either implementation's code.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const newRoot = root;
const args = process.argv.slice(2);
if (!args[0]) { console.error('usage: node tests/similarity-check.mjs <baseline-dir> [upstream-dir ...]'); process.exit(2); }
const oldRoot = args[0];
const upstreamRoots = args.slice(1);
const sha = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12);
function normaliseLines(file) {
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(l => l.length > 20);
}
// Lines that are visible product copy, API endpoints, or generic boilerplate are allowed to match.
const allowed = line => {
  const cjk = (line.match(/[\u3400-\u9fff]/g) || []).length;
  const letters = (line.match(/[A-Za-z]/g) || []).length;
  if (cjk >= 2 && cjk * 2 >= letters) return 'ui-copy';
  if (/^https?:\/\//.test(line) || /https?:\/\/[^\s'"]+/.test(line) && /(api\.github\.com|raw\.githubusercontent\.com|gh-proxy\.com|gh\.llkk\.cc|github\.com)/.test(line)) return 'api-endpoint';
  if (/^(import |struct |final class |@main|window\.|<!doctype|<html|<head|<meta|<\/?script|<\/?div|<\/?section|<\/?header|<link )/i.test(line)) return 'markup-or-framework';
  if (/^[{}()\[\];,]+$/.test(line)) return 'punctuation';
  if (/^(\*|\/\/|\/\*|<!--|#|\$|const |let |var |return |if \(|for \(|function )/.test(line) && cjk === 0 && line.length < 42) return 'short-syntax';
  return null;
};
function compare(newFile, oldFile) {
  if (!fs.existsSync(newFile) || !fs.existsSync(oldFile)) return null;
  const newLines = normaliseLines(newFile), oldLines = normaliseLines(oldFile);
  const oldSet = new Map(); oldLines.forEach(l => oldSet.set(l, (oldSet.get(l) || 0) + 1));
  const newSet = new Set(newLines);
  const matchedNew = newLines.filter(l => oldSet.has(l));
  const allowedMatches = matchedNew.filter(l => allowed(l));
  const substantive = matchedNew.filter(l => !allowed(l));
  return {
    newLongLines: newLines.length, oldLongLines: oldLines.length,
    rawMatchedDistinct: new Set(matchedNew).size, rawOverlapPct: newLines.length ? +(matchedNew.length / newLines.length * 100).toFixed(2) : 0,
    allowedUiOrApiLines: allowedMatches.length,
    substantiveOverlapPct: newLines.length ? +(substantive.length / newLines.length * 100).toFixed(2) : 0,
    substantiveExamples: [...new Set(substantive)].slice(0, 6).map(l => l.slice(0, 100) + (l.length > 100 ? '…' : '')),
  };
}
const pairs = [
  ['Web/index.html', 'StarScout/Web/index.html', 'StarScout/Web/index.html'],
  ['Web/styles.css', 'StarScout/Web/styles.css', 'StarScout/Web/styles.css'],
  ['Web/data.js', 'StarScout/Web/data.js', 'StarScout/Web/data.js'],
  ['Web/app.js', 'StarScout/Web/app.js', 'StarScout/Web/app.js'],
  ['Swift native shell', 'StarScout/WebConsoleController.swift', 'StarScout/ContentView.swift'],
  ['Swift entry', 'StarScout/StarScoutMain.swift', 'StarScout/StarScoutApp.swift'],
];
const report = { at: new Date().toISOString(), compareTo: oldRoot, entries: [] };
for (const [label, newRel, oldRel] of pairs) {
  const r = compare(path.join(newRoot, newRel), path.join(oldRoot, oldRel));
  if (r) report.entries.push({ label, newFile: newRel, baselineFile: oldRel, ...r });
}
const totalNew = report.entries.reduce((s, e) => s + e.newLongLines, 0);
const totalMatched = report.entries.reduce((s, e) => s + e.allowedUiOrApiLines + Math.round(e.substantiveOverlapPct / 100 * e.newLongLines), 0);
report.substantiveOverlapPct = +(report.entries.reduce((s, e) => s + e.substantiveOverlapPct / 100 * e.newLongLines, 0) / (totalNew || 1) * 100).toFixed(2);
report.rawOverlapPct = +(report.entries.reduce((s, e) => s + e.rawOverlapPct / 100 * e.newLongLines, 0) / (totalNew || 1) * 100).toFixed(2);
for (const up of upstreamRoots) {
  if (!fs.existsSync(up)) continue;
  const files = []; (function walk(dir) { for (const n of fs.readdirSync(dir)) { const f = path.join(dir, n), st = fs.statSync(f); if (st.isDirectory()) walk(f); else if (/\.(swift|js|ts|tsx|css|html|kt|kts)$/.test(n) && st.size < 800000) files.push(f); } })(up);
  const newLines = pairs.flatMap(p => normaliseLines(path.join(newRoot, p[1])));
  const upstreamSet = new Set(); files.forEach(f => normaliseLines(f).forEach(l => upstreamSet.add(l)));
  const matched = newLines.filter(l => upstreamSet.has(l));
  const substantive = matched.filter(l => !allowed(l));
  report.entries.push({ label: 'compare vs ' + path.basename(up), newLongLines: newLines.length, upstreamFiles: files.length, rawMatchedDistinct: new Set(matched).size, rawOverlapPct: +(matched.length / (newLines.length || 1) * 100).toFixed(2), substantiveOverlapPct: +(substantive.length / (newLines.length || 1) * 100).toFixed(2), substantiveExamples: [...new Set(substantive)].slice(0, 8).map(l => l.slice(0, 100)) });
}
const out = process.env.SIMILARITY_OUT || path.join(here, 'similarity-last-report.json');
fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
