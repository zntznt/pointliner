#!/usr/bin/env node
// Run tests/browser.mjs in parallel shards that share ONE Chromium (#1735).
//
//     node tools/browser-shards.mjs        # 3 shards
//     node tools/browser-shards.mjs 4      # 4 shards
//
// WHY. One `node --test tests/browser.mjs` runs every check in series, and the time is in the check
// bodies (median 2.6 s, boot about 0.35 s), so sharing pages cannot make it fast. Running several
// copies at once can, but each copy used to launch its own Chromium, and several agents doing that
// started about 112 of them and ran the box out of memory (2026-11-27). Here one Chromium is launched
// as a server, every shard connects to it, and check k belongs to exactly one shard (inShard), so the
// shards together run every check once. Each check still gets its own context, and the root
// afterEach in tests/browser.mjs closes it, so the shards cannot see each other's pages or storage.
//
// CI runs the plain `node --test tests/browser.mjs`; this runner is for a local run.

import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// "2/3" -> { index: 2, total: 3 }. Anything else -> null.
export function parseShard(spec) {
  const m = /^(\d+)\/(\d+)$/.exec(spec || '');
  if (!m) return null;
  const index = +m[1], total = +m[2];
  return index >= 1 && index <= total ? { index, total } : null;
}

// Round robin, not contiguous blocks: the slow checks cluster by area, and a block would hand one
// shard most of them. No shard means every check.
export const inShard = (k, shard) => !shard || k % shard.total === shard.index - 1;

async function main() {
  const total = Number(process.argv[2] || 3);
  if (!Number.isInteger(total) || total < 1) throw new Error('usage: node tools/browser-shards.mjs [shards]');
  const { chromium } = await import('playwright');
  const server = await chromium.launchServer(process.env.PLAYWRIGHT_CHROMIUM_PATH
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {});
  const run = index => new Promise(resolve => {
    const child = spawn(process.execPath, ['--test', 'tests/browser.mjs'], {
      cwd: ROOT,
      env: { ...process.env, POINTLINER_BROWSER_SHARD: `${index}/${total}`, POINTLINER_BROWSER_WS: server.wsEndpoint() },
    });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { out += d; });
    // Printed whole when the shard ends, so three TAP streams do not interleave.
    child.on('close', code => { process.stdout.write(`\n# ── shard ${index}/${total} ──\n${out}`); resolve(code); });
  });
  try {
    const codes = await Promise.all(Array.from({ length: total }, (_, i) => run(i + 1)));
    codes.forEach((code, i) => console.log(`# shard ${i + 1}/${total}: ${code === 0 ? 'pass' : 'FAIL (exit ' + code + ')'}`));
    process.exitCode = codes.every(c => c === 0) ? 0 : 1;
  } finally {
    await server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
