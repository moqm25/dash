import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const root = new URL('../../', import.meta.url);
const publicRoot = new URL('../public/', import.meta.url);
const entry = await readFile(new URL('index.html', root), 'utf8');
const page = await readFile(new URL('index.html', publicRoot), 'utf8');
const app = await readFile(new URL('app.js', publicRoot), 'utf8');

test('root entry stays on the GitHub Pages origin and preserves the selected view', () => {
  const redirect = entry.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(redirect);
  for (const [source, target] of [
    ['https://moqm25.github.io/dash/', 'https://moqm25.github.io/dash/eisenhower/public/'],
    ['https://moqm25.github.io/dash/index.html#schedule', 'https://moqm25.github.io/dash/eisenhower/public/#schedule'],
    ['https://example.com/#live', 'https://example.com/eisenhower/public/#live'],
  ]) {
    let result;
    runInNewContext(redirect, { URL, location: { href: source, hash: new URL(source).hash, replace: value => { result = value; } } });
    assert.equal(result, target);
  }
  assert.match(entry, /http-equiv="refresh" content="0; url=\.\/eisenhower\/public\/"/);
  assert.match(entry, /href="\.\/eisenhower\/public\/"/);
  assert.doesNotMatch(entry, /chatgpt|sign.?in/i);
});

test('every local page asset resolves inside a GitHub project subpath', async () => {
  const deployedPage = new URL('https://moqm25.github.io/dash/eisenhower/public/');
  const assets = [...page.matchAll(/(?:src|href)="([^"#]+)"/g)].map(match => match[1]).filter(value => !/^https?:/.test(value));
  assert.ok(assets.length >= 5);
  for (const asset of assets) {
    assert.match(asset, /^\.\//);
    assert.ok(new URL(asset, deployedPage).pathname.startsWith('/dash/eisenhower/public/'));
    await access(new URL(asset, publicRoot));
  }
  await access(new URL('.nojekyll', root));
});

test('static frontend uses the browser DASH adapter and relative timetable data', async () => {
  assert.match(app, /import \{ getLiveData \} from '\.\/tracker\.js'/);
  assert.match(app, /await getLiveData\(direction\)/);
  assert.match(app, /fetch\('\.\/route-data\.json'\)/);
  assert.doesNotMatch(app, /\/api\/live|chatgpt\.site/);
  for (const module of ['app.js', 'schedule.js', 'tracker.js']) {
    const source = await readFile(new URL(module, publicRoot), 'utf8');
    for (const match of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      assert.match(match[1], /^\.\//);
      await access(new URL(match[1], publicRoot));
    }
  }
});
