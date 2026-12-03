// ADR-033 D7: flags UI text that does not go through a message catalog.
// Phases 1 and 2 are converted, so `scripts/Verify.ps1` runs this with --strict.
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const roots = ['packages/react-sdk/src', 'apps/studio/src'];
// Phase 2 of TASK-033 is done; no file is exempt any more.
const pending = new Set([]);

/** Text that is deliberately not translated, with the reason. A line with `i18n-ignore` is skipped too. */
const allowed = new Map([
  ['Report', 'the title attribute inside the iframe code sample a host copies'],
  ['Nguyễn Văn A', 'an example person name in a placeholder'],
]);

const patterns = [
  // JSX text that starts with a capital letter and has a word in it: >Save draft<
  { name: 'JSX text', regex: />\s*([A-Z][a-z]+(?:[ ,.'’?!:-]+[A-Za-z0-9’']+)+[.…?!]?)\s*</g },
  // Literal accessible names and hints: aria-label="Close" title="More" placeholder="Search…"
  { name: 'attribute', regex: /\b(?:aria-label|title|placeholder|alt)="([A-Z][^"{}]{2,})"/g },
];

function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'i18n' && entry.name !== 'node_modules') walk(full, files); }
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !/\.d\.ts$/.test(entry.name)) files.push(full);
  }
  return files;
}

const findings = [];
let skipped = 0;
for (const base of roots) {
  for (const file of walk(path.join(root, base))) {
    const relative = path.relative(root, file).split(path.sep).join('/');
    if (pending.has(relative)) { skipped += 1; continue; }
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, index) => {
      if (line.includes('i18n-ignore')) return;
      for (const pattern of patterns) {
        for (const match of line.matchAll(pattern.regex)) {
          const text = match[1].trim();
          if (allowed.has(text)) continue;
          findings.push(`${relative}:${index + 1} ${pattern.name}: ${text}`);
        }
      }
    });
  }
}

const strict = process.argv.includes('--strict');
if (findings.length) {
  console.log(`check-i18n: ${findings.length} possible untranslated string(s)${strict ? '' : ' (warning only)'}:`);
  for (const line of findings) console.log(`  ${line}`);
} else {
  console.log('check-i18n: no untranslated UI text found.');
}
console.log(`check-i18n: ${skipped} file(s) exempt, ${allowed.size} allowed string(s).`);
process.exit(strict && findings.length ? 1 : 0);
