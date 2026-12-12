const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

// Ratchet: the number of `!important` in first-party CSS may only go down.
// When you remove some, lower BASELINE. Never raise it; fix the cascade instead.
const BASELINE = 486; // 482 + 4 that override inline styles written by JS (composer auto-size, rgBody grid columns)

const web = path.resolve(__dirname, '../web');
const skip = new Set(['vendor', 'rich-document', 'kit', 'fonts', 'provider-icons', 'worker-avatars', 'skill-icons']);

function cssFiles(dir) {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    if (entry.isDirectory()) return skip.has(entry.name) ? [] : cssFiles(path.join(dir, entry.name));
    return entry.name.endsWith('.css') ? [path.join(dir, entry.name)] : [];
  });
}

const files = cssFiles(web);
const source = files.map(file => fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));

test('first-party CSS does not add !important', () => {
  const count = source.reduce((sum, text) => sum + (text.match(/!important/g) || []).length, 0);
  assert.ok(count <= BASELINE, `!important count ${count} exceeds baseline ${BASELINE}; fix the cascade instead of forcing it`);
});

test('font sizes and radii use the shared tokens', () => {
  const offenders = [];
  files.forEach((file, i) => {
    if (/\/(runteams|modules\/[a-z]+|ui\/[a-z-]+)\.css$/.test(file.replace(/\\/g, '/')) === false) return;
    const text = source[i];
    for (const m of text.matchAll(/font-size:\s*calc\((10|11|12|13|14)px \* var\(--interface-font-scale/g)) offenders.push(`${path.basename(file)}: ${m[0]}`);
    for (const m of text.matchAll(/border-radius:\s*(4|6|8|12)px(?=[;}!\s])/g)) offenders.push(`${path.basename(file)}: ${m[0]}`);
  });
  assert.ok(offenders.length <= 0, `use var(--fs-*) / var(--radius-*) instead:\n${offenders.slice(0, 10).join('\n')}`);
});

test('composer rules live only in ui/composer.css', () => {
  const token = /\.(ccomposer|conversation-composer|conversation-home-composer|cfoot|copt|cattach-btn|sendbtn|conversation-composer-stop|pipeline-messages-toggle)\b/;
  const owner = path.join(web, 'ui', 'composer.css');
  const offenders = [];
  files.forEach((file, i) => {
    if (file === owner || ['workspace-theme.css', 'load-failure.css'].includes(path.basename(file))) return; // theme palette and the load-failure retry state own their own composer selectors
    const text = source[i];
    for (const match of text.matchAll(/(^|[{}])\s*([^{}@][^{}]*)\{/g)) {
      const parts = match[2].split(/,(?![^(]*\))/).map(part => part.trim());
      const plain = part => part.replace(/:(is|where|not|has)\((?:[^()]|\([^()]*\))*\)/g, '');
      if (parts.length && parts.every(part => token.test(plain(part)))) offenders.push(`${path.relative(web, file)}: ${match[2].trim().slice(0, 80)}`);
    }
  });
  assert.deepEqual(offenders, [], 'Move composer rules into web/ui/composer.css (the single owner)');
});
