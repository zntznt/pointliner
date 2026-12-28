// node tools/build.mjs [--check] — assemble the standalone app without executing its sources.
import { lstatSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const src = join(root, 'src');
const output = join(root, 'index.html');
const part = /^(shell|styles|legacy|assets)\/[a-z0-9]+(?:-[a-z0-9]+)*\.(html|css|js|txt)$/;
const feature = /^legacy\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-z0-9]+(?:-[a-z0-9]+)*\.js$/;

// Inventory actual names before reading any files. Never follow links, even for the manifest.
function inventory(dir, prefix = '', files = new Set()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) inventory(join(dir, entry.name), name + '/', files);
    else if (entry.isFile()) files.add(name);
    else throw new Error('Not a regular file or directory: src/' + name);
  }
  return files;
}

// A leaf module has one insertion point and a matching final export list. Keep the
// declarations exactly where the classic script needs them, including const initialization.
const coreImport = /^import \{ ([\w$]+(?:, [\w$]+)*) \} from '((?:\.\.\/){1,2})(core\/[a-z0-9]+(?:-[a-z0-9]+)*\.mjs)';\n/gm;
function scriptPart(path, bytes, files) {
  // latin1 maps bytes 1:1; only the ASCII module boundary lines are interpreted.
  const expanded = bytes.toString('latin1').replace(coreImport, (_, names, prefix, file) => {
    if (prefix !== (feature.test(path) ? '../../' : '../')) throw new Error('Wrong core import depth in src/' + path);
    if (!files.delete(file)) throw new Error('Missing or duplicate core module: src/' + file);
    const code = readFileSync(join(src, file), 'latin1');
    const end = 'export { ' + names + ' };\n';
    if (!code.endsWith('\n' + end)) throw new Error('Expected matching final export in src/' + file + ': ' + end.trim());
    return code.slice(0, -end.length);
  });
  const result = Buffer.from(expanded, 'latin1');
  // Unsupported imports and stray exports must fail before replacing a working build.
  new Script("'use strict';\n" + result.toString('utf8'), { filename: path });
  return result;
}

function assemble() {
  if (!lstatSync(src).isDirectory()) throw new Error('src must be a directory, not a link');
  const files = inventory(src);
  if (!files.delete('manifest.json')) throw new Error('Missing src/manifest.json');
  const paths = JSON.parse(readFileSync(join(src, 'manifest.json'), 'utf8'));
  if (!Array.isArray(paths) || !paths.length) throw new Error('Expected a nonempty array in src/manifest.json');
  for (const path of paths) {
    if (typeof path !== 'string' || !(part.test(path) || feature.test(path))) throw new Error('Invalid source path: ' + JSON.stringify(path));
    if (!files.delete(path)) throw new Error('Missing or duplicate part: src/' + path);
  }
  const chunks = paths.map(path => {
    const bytes = readFileSync(join(src, path));
    return path.endsWith('.js') ? scriptPart(path, bytes, files) : bytes;
  });
  if (files.size) throw new Error('Unlisted files in src/: ' + [...files].join(', '));
  return Buffer.concat(chunks);
}

function build(args) {
  if (args.length && (args.length !== 1 || args[0] !== '--check')) throw new Error('Usage: node tools/build.mjs [--check]');
  const bytes = assemble();
  const target = lstatSync(output, { throwIfNoEntry: false });
  if (target && !target.isFile()) throw new Error('index.html must be a regular file');
  if (args.length) {
    if (!target || !readFileSync(output).equals(bytes)) throw new Error('Missing or stale index.html. Run node tools/build.mjs');
    console.log('index.html is up to date.');
    return;
  }
  // Stage on the same filesystem so a failed write leaves the previous app intact.
  const temp = mkdtempSync(join(root, '.build-'));
  try {
    const file = join(temp, 'index.html');
    writeFileSync(file, bytes);
    renameSync(file, output);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  console.log('Built index.html (' + bytes.length + ' bytes).');
}

try { build(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
