import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const EMOJI_RE = /[\u{10000}-\u{10FFFF}\u2600-\u27BF\u2300-\u23FF\u2B50\u2B55\u200D\uFE0F\u25B6]/u;

const GLOBAL_PRIVATE_PATTERNS = [
  /\b[a-z0-9._%+-]+@(?:qq|163|126|gmail|outlook|hotmail)\.com\b/i,
  /(?:[A-Z]:\\(?:Users|project|code|profile)\\|\/Users\/[A-Za-z0-9._-]+\/)/i,
  /-----BEGIN (?:OPENSSH|RSA|EC|DSA|PGP) PRIVATE KEY-----/,
];

const NON_TEST_PRIVATE_IP_RE =
  /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})\b/;

function walkFiles(dir, exts) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

describe('repository hygiene gates', () => {
  it('enforces zero emojis across all README files', () => {
    const docs = walkFiles(ROOT, ['.md']);
    assert.ok(docs.length >= 3, 'Expected root and script README files');
    for (const file of docs) {
      const content = fs.readFileSync(file, 'utf8');
      const match = content.match(EMOJI_RE);
      assert.equal(
        match,
        null,
        `Found disallowed emoji/symbol in ${path.relative(ROOT, file)}: ${match?.[0]}`
      );
    }
  });

  it('contains no personal emails, private keys, local filesystem paths, or internal IPs', () => {
    const files = walkFiles(ROOT, ['.md', '.js', '.mjs', '.json', '.yml', '.yaml']);
    for (const file of files) {
      const rel = path.relative(ROOT, file).replace(/\\/g, '/');
      const content = fs.readFileSync(file, 'utf8');
      for (const pattern of GLOBAL_PRIVATE_PATTERNS) {
        const hit = content.match(pattern);
        assert.equal(hit, null, `Privacy leak pattern matched in ${rel}: ${hit?.[0]}`);
      }
      if (!rel.startsWith('tests/')) {
        const ipHit = content.match(NON_TEST_PRIVATE_IP_RE);
        assert.equal(ipHit, null, `Private/CGNAT IP matched in ${rel}: ${ipHit?.[0]}`);
      }
    }
  });
});
