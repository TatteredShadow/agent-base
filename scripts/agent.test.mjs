// 把 agent.mjs 和 roles/ 拷到临时目录，配一个假的 agent 命令，从命令行整条跑一遍。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
// 目录名带空格，顺带守住“路径有空格也能跑”。
const tmp = mkdtempSync(join(tmpdir(), 'agent base '));
const fw = join(tmp, 'fw');
const work = join(tmp, 'work');
after(() => rmSync(tmp, { recursive: true, force: true }));

mkdirSync(join(fw, 'scripts'), { recursive: true });
cpSync(join(HERE, 'agent.mjs'), join(fw, 'scripts', 'agent.mjs'));
cpSync(join(HERE, '..', 'roles'), join(fw, 'roles'), { recursive: true });
writeFileSync(join(fw, 'roles', 'ghost.md'), '# 角色：没装的 agent\n');
writeFileSync(join(fw, 'roles', 'rooted.md'), '# 角色：命令里带 {root}\n');

// 假 agent：从标准输入读任务，按任务里的记号行动。带 --agy 时按 agy 的一行一条 JSON 收发。
const fake = join(fw, 'fake.mjs');
writeFileSync(
  fake,
  `import { readFileSync, writeFileSync } from 'node:fs';
const agy = process.argv.includes('--agy');
const raw = readFileSync(0, 'utf8');
const input = agy ? JSON.parse(raw).message.content : raw;
if (input.includes('DO_WRITE')) writeFileSync('touched.txt', String(Date.now()));
let reply = '';
if (input.includes('DO_ECHO')) reply += input + '\\n';
const say = input.match(/SAY:(.*)/);
if (say) reply += say[1] + '\\n';
if (agy) {
  const failed = input.includes('DO_ERROR');
  console.log(JSON.stringify({ event: 'init', conversation_id: 'c1' }));
  console.log(JSON.stringify({ event: 'result', result: { status: failed ? 'ERROR' : 'SUCCESS', response: reply, error: failed ? '模型不可用' : '' } }));
} else {
  process.stdout.write(reply);
}
`,
);
writeFileSync(
  join(fw, 'agents.config.json'),
  JSON.stringify({
    roles: {
      advisor: { agent: 'fake', access: 'read' },
      worker: { agent: 'fake', access: 'write' },
      reviewer: { agent: 'fake', access: 'read', gate: true },
      ghost: { agent: 'missing', access: 'read' },
      copy: { agent: 'fakeAgy', access: 'read' },
      rooted: { agent: 'fakeRooted', access: 'read' },
    },
    agents: {
      fake: { read: `node "${fake}"`, write: `node "${fake}"` },
      fakeRooted: { read: 'node "{root}/fake.mjs"' },
      fakeAgy: { io: 'agy-json', read: `node "${fake}" --agy` },
      missing: { read: 'no-such-agent-cli-for-test' },
    },
  }),
);

mkdirSync(work);
spawnSync('git', ['init', '-q'], { cwd: work });

function agent(...args) {
  return spawnSync(process.execPath, [join(fw, 'scripts', 'agent.mjs'), ...args], { encoding: 'utf8' });
}

test('角色说明和任务一起交给 agent', () => {
  const r = agent('advisor', work, 'DO_ECHO 给登录页出个方案');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^# 角色：顾问/);
  assert.match(r.stdout, /# 任务\s+DO_ECHO 给登录页出个方案/);
});

test('任务可以从文件读', () => {
  const file = join(tmp, 'task.md');
  writeFileSync(file, 'DO_ECHO 文件里的任务');
  const r = agent('advisor', work, `@${file}`);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /文件里的任务/);
});

test('只读角色改了文件，退出码 4', () => {
  const r = agent('advisor', work, 'DO_WRITE');
  assert.equal(r.status, 4);
  assert.match(r.stderr, /只读角色 advisor 改动了/);
  rmSync(join(work, 'touched.txt'));
});

test('可写角色可以改文件', () => {
  const r = agent('worker', work, 'DO_WRITE SAY:改好了');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(work, 'touched.txt')));
  rmSync(join(work, 'touched.txt'));
});

test('交回空内容，退出码 70', () => {
  assert.equal(agent('advisor', work, '什么都不说').status, 70);
  assert.equal(agent('copy', work, '什么都不说').status, 70);
});

test('命令里的 {root} 换成框架目录', () => {
  const r = agent('rooted', work, 'SAY:好');
  assert.equal(r.status, 0, r.stderr);
});

test('把关：不过是 1，满两轮是 2，之后不加 --again 不再开审', () => {
  assert.equal(agent('reviewer', work, 'SAY:VERDICT: BLOCK').status, 1);
  assert.equal(agent('reviewer', work, 'SAY:VERDICT: BLOCK').status, 2);

  const refused = agent('reviewer', work, 'SAY:VERDICT: PASS');
  assert.equal(refused.status, 2);
  assert.equal(refused.stdout, '', '满轮后不该再跑 agent');
  assert.match(refused.stderr, /--again/);

  assert.equal(agent('reviewer', work, 'SAY:VERDICT: BLOCK', '--again').status, 1, '--again 后轮数从头算');
  assert.equal(agent('reviewer', work, 'SAY:**VERDICT: PASS**').status, 0);
  assert.equal(agent('reviewer', work, 'SAY:VERDICT: BLOCK').status, 1, '通过后轮数清零');
  assert.equal(agent('reviewer', work, 'SAY:VERDICT: PASS').status, 0);
});

test('把关：没有结论行，退出码 3', () => {
  const r = agent('reviewer', work, 'SAY:看起来没问题');
  assert.equal(r.status, 3);
});

test('角色不存在，退出码 64 并列出可用角色', () => {
  const r = agent('nobody', work, '任务');
  assert.equal(r.status, 64);
  assert.match(r.stderr, /可用角色：advisor、worker、reviewer、ghost、copy、rooted/);
});

test('agy 的 JSON 收发：任务包成一条消息送进去，只把回复正文打出来', () => {
  const r = agent('copy', work, 'DO_ECHO 改一下按钮文案');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^# 角色：文案与交互顾问/);
  assert.match(r.stdout, /改一下按钮文案/);
  assert.doesNotMatch(r.stdout, /"event"/);
});

test('agy 回报出错，退出码 70 并带上原因', () => {
  const r = agent('copy', work, 'DO_ERROR');
  assert.equal(r.status, 70);
  assert.match(r.stderr, /模型不可用/);
});

test('目录不存在，退出码 64', () => {
  assert.equal(agent('advisor', join(tmp, 'nowhere'), '任务').status, 64);
});

test('agent 没装，退出码 70 并说明怎么办', () => {
  const r = agent('ghost', work, '任务');
  assert.equal(r.status, 70);
  assert.match(r.stderr, /没装就先装上并登录/);
});
