// 规则文件和角色配置要对得上：入口文件都引入 AGENTS.md，每个角色都有说明和可用的命令。
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => (existsSync(join(ROOT, path)) ? readFileSync(join(ROOT, path), 'utf8') : null);

export const name = 'rule-files';
export const fix =
  'CLAUDE.md 里单独一行写 @AGENTS.md，GEMINI.md 里单独一行写 @./AGENTS.md；' +
  'agents.config.json 的每个角色要有 roles/<角色>.md（首行以 "# 角色：" 开头）和 agents.<agent>.<access> 命令；' +
  '带 gate 的角色，说明里要写明最后一行输出 VERDICT: PASS 或 VERDICT: BLOCK';

export function run() {
  const bad = [];

  for (const entry of ['CLAUDE.md', 'GEMINI.md']) {
    if (!/^@(\.\/)?AGENTS\.md\s*$/m.test(read(entry) ?? '')) bad.push(`${entry} 没有引入 AGENTS.md`);
  }

  const { roles, agents } = JSON.parse(read('agents.config.json'));
  for (const [role, spec] of Object.entries(roles)) {
    if (!agents[spec.agent]?.[spec.access]) bad.push(`角色 ${role} 要用的 agents.${spec.agent}.${spec.access} 没有命令`);

    const text = read(`roles/${role}.md`);
    if (text === null) {
      bad.push(`缺少 roles/${role}.md`);
      continue;
    }
    if (!text.startsWith('# 角色：')) bad.push(`roles/${role}.md 首行不是 "# 角色：…"`);
    if (spec.gate && !(text.includes('VERDICT: PASS') && text.includes('VERDICT: BLOCK'))) {
      bad.push(`把关角色 ${role} 的说明没有要求输出 VERDICT 结论行`);
    }
  }

  return bad;
}
