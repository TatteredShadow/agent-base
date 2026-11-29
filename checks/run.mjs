#!/usr/bin/env node
// 合并前检查：node checks/run.mjs
// 同目录每个 *.check.mjs 导出 name、fix（怎么改）和 run()（返回违规列表，每条是一个稳定的字符串）。
// debt.json 记着加检查时已有的违规，只许减少：新违规报错；欠账里已经改好的也报错，要求删掉那一条。
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));
const debt = JSON.parse(readFileSync(join(DIR, 'debt.json'), 'utf8'));
let failed = false;

for (const file of readdirSync(DIR).filter((f) => f.endsWith('.check.mjs')).sort()) {
  const check = await import(pathToFileURL(join(DIR, file)));
  const found = await check.run();
  const owed = debt[check.name] ?? [];
  const fresh = found.filter((v) => !owed.includes(v));
  const paid = owed.filter((v) => !found.includes(v));

  for (const v of fresh) console.error(`✗ ${check.name}：${v}`);
  if (fresh.length) console.error(`  怎么改：${check.fix}`);
  for (const v of paid) console.error(`✗ ${check.name}：这条欠账已经还清，从 checks/debt.json 里删掉：${v}`);

  if (fresh.length || paid.length) failed = true;
  else console.log(`✓ ${check.name}${owed.length ? `（欠账 ${owed.length} 条）` : ''}`);
}

process.exit(failed ? 1 : 0);
