import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SCRIPTS_DIR = path.join(ROOT, 'scripts');
const RAW_BASE = 'https://raw.githubusercontent.com/dengyie/userscripts/main/scripts';
const UNIQUE_KEYS = ['name', 'namespace', 'version', 'description', 'author', 'license', 'downloadURL', 'updateURL'];

function discoverUserscripts() {
  if (!fs.existsSync(SCRIPTS_DIR)) return [];
  const entries = fs.readdirSync(SCRIPTS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  const files = [];
  for (const dir of entries) {
    const subdir = path.join(SCRIPTS_DIR, dir.name);
    for (const entry of fs.readdirSync(subdir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.user.js')) {
        files.push({ dirName: dir.name, fileName: entry.name, fullPath: path.join(subdir, entry.name) });
      }
    }
  }
  return files.sort((a, b) => a.fullPath.localeCompare(b.fullPath));
}

function parseHeader(source) {
  const match = source.match(/\/\/ ==UserScript==\r?\n([\s\S]*?)\r?\n\/\/ ==\/UserScript==/);
  assert.ok(match, 'Missing // ==UserScript== metadata block');
  const fields = new Map();
  for (const line of match[1].split(/\r?\n/)) {
    const item = line.match(/^\/\/\s+@([A-Za-z0-9_-]+)\s+(.+?)\s*$/);
    if (!item) continue;
    const [, key, value] = item;
    if (!fields.has(key)) fields.set(key, []);
    fields.get(key).push(value);
  }
  return fields;
}

const scripts = discoverUserscripts();
assert.ok(scripts.length > 0, 'No *.user.js files discovered under scripts/*/');

for (const script of scripts) {
  execFileSync(process.execPath, ['--check', script.fullPath], { stdio: 'pipe' });
  const content = fs.readFileSync(script.fullPath, 'utf8');
  const header = parseHeader(content);
  for (const key of UNIQUE_KEYS) {
    assert.ok(header.has(key), `${script.fileName}: missing @${key}`);
    assert.equal(header.get(key).length, 1, `${script.fileName}: duplicate @${key} header`);
  }
  assert.ok(
    header.has('match') || header.has('include'),
    `${script.fileName}: must declare at least one @match or @include`
  );
  for (const connectHost of header.get('connect') || []) {
    assert.ok(!connectHost.includes('*'), `${script.fileName}: wildcard @connect is disallowed (${connectHost})`);
  }
  const expectedUrl = `${RAW_BASE}/${script.dirName}/${script.fileName}`;
  assert.equal(header.get('downloadURL')[0], expectedUrl, `${script.fileName}: unexpected @downloadURL`);
  assert.equal(header.get('updateURL')[0], expectedUrl, `${script.fileName}: unexpected @updateURL`);
  console.log(`CHECK_OK: ${script.dirName}/${script.fileName} (v${header.get('version')[0]})`);
}
