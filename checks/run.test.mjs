// 把 run.mjs 拷到临时目录，配一个假检查和欠账，从命令行整条跑一遍。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const tmp = mkdtempSync(join(tmpdir(), 'checks-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
cpSync(join(dirname(fileURLToPath(import.meta.url)), 'run.mjs'), join(tmp, 'run.mjs'));

function runWith(found, debt) {
  writeFileSync(
    join(tmp, 'demo.check.mjs'),
    `export const name = 'demo';
export const fix = '把它改掉';
export const run = () => ${JSON.stringify(found)};
`,
  );
  writeFileSync(join(tmp, 'debt.json'), JSON.stringify(debt));
  return spawnSync(process.execPath, [join(tmp, 'run.mjs')], { encoding: 'utf8' });
}

test('没有违规就通过', () => {
  assert.equal(runWith([], {}).status, 0);
});

test('新违规不过，并说明怎么改', () => {
  const r = runWith(['a.js 用了旧写法'], {});
  assert.equal(r.status, 1);
  assert.match(r.stderr, /demo：a\.js 用了旧写法/);
  assert.match(r.stderr, /怎么改：把它改掉/);
});

test('记在欠账里的旧违规放行', () => {
  const r = runWith(['a.js 用了旧写法'], { demo: ['a.js 用了旧写法'] });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /欠账 1 条/);
});

test('欠账之外再多一条就不过', () => {
  const r = runWith(['a.js 用了旧写法', 'b.js 用了旧写法'], { demo: ['a.js 用了旧写法'] });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /b\.js/);
  assert.doesNotMatch(r.stderr, /a\.js/);
});

test('欠账还清了却没删，不过', () => {
  const r = runWith([], { demo: ['a.js 用了旧写法'] });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /从 checks\/debt\.json 里删掉/);
});
