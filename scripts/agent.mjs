#!/usr/bin/env node
// 派活入口：node scripts/agent.mjs <角色> <目录> "<任务>" [--again]    任务写成 @文件路径 就从文件读。
// 角色由哪个 agent 来当、能不能写文件，在 agents.config.json；角色说明在 roles/<角色>.md。
// agent 默认按纯文本收发；配置里写了 "io": "agy-json" 的，按 agy 的一行一条 JSON 收发。
//
// 退出码
//   0  跑完（把关角色：审查通过）
//   1  审查有挡上线的问题，修完再审
//   2  已审满 MAX_ROUNDS 轮仍未通过，交用户决定放行还是继续审；之后不加 --again 不再开审
//   3  审查没有给出结论行
//   4  只读角色改动了文件
//   64 用法或配置有错
//   70 agent 本身没跑成功，或交回了空内容
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_ROUNDS = 2;

function fail(code, message) {
  console.error(`agent: ${message}`);
  process.exit(code);
}

function git(dir, ...args) {
  const result = spawnSync('git', args, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28 });
  return result.status === 0 ? result.stdout.trim() : null;
}

// 工作区的指纹，只读角色跑前跑后各取一次来比对。
// 看不到未跟踪文件的内容变化，所以它是绊线，真正的限制靠各 agent 命令自己的只读模式。
function snapshot(dir) {
  if (git(dir, 'rev-parse', '--is-inside-work-tree') !== 'true') return null;
  return [git(dir, 'status', '--porcelain', '-uall'), git(dir, 'diff'), git(dir, 'diff', '--cached')].join('\n');
}

// 审查轮数按“角色:分支”记在 .git 目录里，不进版本库。
function loadRounds(dir, role) {
  const path = git(dir, 'rev-parse', '--git-path', 'agent-rounds.json');
  if (path === null) fail(64, `把关角色 ${role} 要在 git 仓库里跑，${dir} 不是`);
  const file = resolve(dir, path);
  const all = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const key = `${role}:${git(dir, 'symbolic-ref', '--short', '-q', 'HEAD') ?? 'detached'}`;
  return { file, all, key };
}

// 任务全文走标准输入，命令行里只有配置里写死的参数，所以开 shell 也不会被任务内容注入。
// 开 shell 是因为 Windows 上 npm 装的命令是 .cmd，不经 shell 起不来。
function run(command, dir, input, echo) {
  return new Promise((done) => {
    const child = spawn(command, { cwd: dir, shell: true, stdio: ['pipe', 'pipe', 'inherit'] });
    let out = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      out += chunk;
      if (echo) process.stdout.write(chunk);
    });
    child.on('error', () => done({ code: 127, out }));
    child.on('close', (code) => done({ code, out }));
    child.stdin.on('error', () => {}); // 命令起不来时写入会报 EPIPE，原因由退出码说明
    child.stdin.end(input);
  });
}

// agy 的无界面模式只从标准输入收“一行一条 JSON”的消息，回复在最后一条 result 事件里。
function agyResult(out) {
  for (const line of out.split('\n').reverse()) {
    if (!line.includes('"result"')) continue;
    const message = JSON.parse(line);
    if (message.event === 'result') return message.result;
  }
  return null;
}

const [role, dirArg, taskArg, flag] = process.argv.slice(2);
const config = JSON.parse(readFileSync(join(ROOT, 'agents.config.json'), 'utf8'));
const roleNames = Object.keys(config.roles).join('、');

if (!role || !dirArg || !taskArg) {
  fail(64, `用法：node scripts/agent.mjs <角色> <目录> "<任务>"（任务写成 @文件路径 就从文件读）。可用角色：${roleNames}`);
}
const spec = config.roles[role];
if (!spec) {
  fail(64, `没有角色 ${role}。可用角色：${roleNames}。要新增，在 agents.config.json 的 roles 里加一项，并写 roles/${role}.md`);
}
// 命令里的 {root} 换成本框架所在目录，用来指向随框架带的文件；命令是在 <目录> 里跑的。
const template = config.agents[spec.agent]?.[spec.access];
if (!template) fail(64, `agents.config.json 里没有 agents.${spec.agent}.${spec.access} 这条命令`);
if (template.includes('{root}') && /["$`%]/.test(ROOT)) {
  fail(64, `框架所在路径 ${ROOT} 里有 " $ \` % 这类字符，拼进命令会被 shell 误解析。把框架挪到不含这些字符的路径`);
}
const command = template.replaceAll('{root}', ROOT);
const dir = resolve(dirArg);
if (!existsSync(dir) || !statSync(dir).isDirectory()) fail(64, `目录不存在：${dir}`);

const task = taskArg.startsWith('@') ? readFileSync(resolve(taskArg.slice(1)), 'utf8') : taskArg;
const roleText = readFileSync(join(ROOT, 'roles', `${role}.md`), 'utf8');
const prompt = `${roleText.trim()}\n\n# 任务\n\n${task.trim()}\n`;

const readOnly = spec.access === 'read';
const before = readOnly ? snapshot(dir) : null;
if (readOnly && before === null) console.error(`agent: ${dir} 不是 git 仓库，无法核对只读角色有没有改文件`);
const rounds = spec.gate ? loadRounds(dir, role) : null;
if (rounds && flag === '--again') {
  delete rounds.all[rounds.key];
} else if (rounds && (rounds.all[rounds.key] ?? 0) >= MAX_ROUNDS) {
  fail(2, `已审 ${MAX_ROUNDS} 轮仍未通过，这次没有再审。交给用户决定：放行，还是继续审。用户同意继续后，在命令末尾加 --again`);
}

const agyJson = config.agents[spec.agent].io === 'agy-json';
const input = agyJson ? `${JSON.stringify({ event: 'user', message: { content: prompt } })}\n` : prompt;
let { code, out } = await run(command, dir, input, !agyJson);

if (code !== 0) {
  fail(70, `${spec.agent} 没跑成功（退出码 ${code}）：${command}。没装就先装上并登录，或在 agents.config.json 里把角色 ${role} 换给已装的 agent`);
}
if (agyJson) {
  const result = agyResult(out);
  if (result?.status !== 'SUCCESS') fail(70, `${spec.agent} 没有给出结果：${result?.error || '输出里没有 result 事件'}`);
  out = result.response;
  process.stdout.write(out);
}
if (readOnly && snapshot(dir) !== before) {
  fail(4, `只读角色 ${role} 改动了 ${dir} 里的文件。用 git status 和 git diff 看它改了什么并撤回`);
}
if (!out.trim()) {
  fail(70, `${spec.agent} 交回了空内容。多半是它要用的工具在无人值守时被拒绝了，看上面它自己的提示；换个不需要那种工具的问法，或把角色 ${role} 换给别的 agent`);
}
if (rounds) {
  const verdict = [...out.matchAll(/^\W*VERDICT:\s*(PASS|BLOCK)\W*$/gm)].at(-1)?.[1];
  if (!verdict) fail(3, '审查没有给出结论行（VERDICT: PASS 或 VERDICT: BLOCK），这次不算，重新派一次');
  const round = verdict === 'PASS' ? 0 : (rounds.all[rounds.key] ?? 0) + 1;
  if (round) rounds.all[rounds.key] = round;
  else delete rounds.all[rounds.key];
  writeFileSync(rounds.file, JSON.stringify(rounds.all, null, 2));
  if (round >= MAX_ROUNDS) fail(2, `已审 ${round} 轮仍有挡上线的问题。停下来交给用户决定：放行，还是继续审。用户同意继续后，在命令末尾加 --again`);
  if (round) fail(1, `第 ${round} 轮审查有挡上线的问题，修完再审`);
}
