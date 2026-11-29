# agent-base

让多个 AI 编程 agent 分工协作的基础框架：一份共用规则、四个角色说明、一个派活脚本、一套合并前检查。

思路来自数字生命卡兹克的文章[《我是如何让 Claude、GPT 和 Gemini 完美协同的》](https://x.com/Khazix0918/status/2124680457623425334)：每个模型都偏科，所以让一个主 agent 听懂需求、拆解和验收，把独立方案、文案、成块的后端代码和合并前审查分给最合适的模型。

这个仓库把文章里绑定在具体模型上的做法抽成了**角色**。哪个角色由哪个 agent 来当，只在 `agents.config.json` 里改一行。

## 角色

| 角色 | 默认由谁当 | 权限 | 什么时候用 |
|---|---|---|---|
| `advisor` 顾问 | Antigravity CLI，Gemini 4 Neon（high） | 只读 | 大方案：主 agent 自己出一份，同时请它独立出一份，再合并 |
| `copy` 文案与交互顾问 | Antigravity CLI，Gemini 4 Neon（high） | 只读 | 界面文案和交互，主 agent 先做一版再请它改 |
| `worker` 执行者 | Codex，GPT-6.2 Astra（high） | 可写 | 接口已定死、和界面无关的成块模块 |
| `reviewer` 审查 | Codex，GPT-6.2 Sol（high） | 只读，把关 | 合并前必过 |

主 agent 就是你直接对话的那个，可以是 Claude Code、Cursor、Codex 或别的，只要它会读 `AGENTS.md`。

## 目录

```
AGENTS.md               所有 agent 共用的规则
CLAUDE.md  GEMINI.md    各一行，只引入 AGENTS.md
agents.config.json      角色由谁来当、能不能写文件
roles/                  四个角色说明，派活时放在任务开头
scripts/agent.mjs       派活入口
scripts/agy-read.json   Antigravity CLI 只读运行时用的权限
checks/                 合并前检查和欠账账本
.github/workflows/      推送和合并请求时自动跑检查与测试
```

## 开始用

需要 Node.js 20 以上和 Git。框架本身没有任何依赖。

**1. 装好要用的命令行并各登录一次**

| 命令行 | 安装 | 登录 |
|---|---|---|
| Codex | `npm install -g @openai/codex` | 运行 `codex` |
| Antigravity CLI | Windows：`irm https://antigravity.google/cli/install.ps1 \| iex`<br>macOS / Linux：`curl -fsSL https://antigravity.google/cli/install.sh \| bash` | 运行 `agy` |
| Claude Code | `npm install -g @anthropic-ai/claude-code` | 运行 `claude` |

Google 的个人订阅（AI Pro / Ultra）现在走 Antigravity CLI，不走 Gemini CLI。只用其中一两家也可以，把用不到的角色在配置里换给已有的 agent。

**2. 确认框架本身是好的**

```
npm run check
```

**3. 接入你的项目**

把本仓库的文件拷到项目根目录，改 `AGENTS.md` 开头“项目”一节的三行：项目是什么、怎么跑检查、交付到哪一步算完。

## 派活

```
node scripts/agent.mjs <角色> <目录> "<任务>"
```

任务长就写进文件，用 `@文件路径` 传。`<目录>` 是 agent 干活的地方，执行者建议给一个单独的工作树。

```
node scripts/agent.mjs advisor . "@tasks/login-redesign.md"
node scripts/agent.mjs worker ../my-app-worker "@tasks/rate-limiter.md"
node scripts/agent.mjs reviewer . "审查 git diff main...HEAD"
```

平时这些命令由主 agent 按 `AGENTS.md` 的“派活”一节自己调用，不需要你手动敲。

| 退出码 | 含义 |
|---|---|
| 0 | 跑完；审查角色表示通过 |
| 1 | 审查发现挡上线的问题，修完再审 |
| 2 | 已审两轮仍未通过。之后不再开审，由你决定放行还是继续；继续就在命令末尾加 `--again` |
| 3 | 审查没有给出结论 |
| 4 | 只读角色改动了文件 |
| 64 | 用法或配置有错 |
| 70 | agent 没跑成功，或交回了空内容 |

## 换人、加角色

`agents.config.json` 分两段。

`roles` 写每个角色由谁当：

```json
"reviewer": { "agent": "codex", "access": "read", "gate": true }
```

- `agent`：用下面 `agents` 里的哪一个
- `access`：`read` 只读，`write` 可写
- `gate`：是否把关。把关角色必须在最后一行给出 `VERDICT: PASS` 或 `VERDICT: BLOCK`

`agents` 写每个命令行在只读和可写时各用什么命令。任务全文从标准输入送进去，命令里只放固定参数。命令里的 `{root}` 会换成框架所在目录。

模型和推理强度也写在这些命令里：

| 命令行 | 指定模型 | 指定推理强度 | 查可用模型 |
|---|---|---|---|
| Codex | `-m gpt-6.2-sol` | `-c model_reasoning_effort=high` | 以账号为准 |
| Antigravity CLI | `--model gemini-4-neon-high` | 模型名自带档位（`-low` 到 `-xhigh`） | `agy models` |
| Claude Code | `--model <别名或全名>` | `--effort high` | 以账号为准 |

模型是按“命令行 + 只读或可写”设的。两个角色想用同一个命令行的不同模型，就把 `agents` 里那一项整份复制成新的一项（比如 `agy-flash`，`io` 那行也要带上），只改模型参数，再把其中一个角色指过去。

Gemini 4 Neon 需要 Antigravity 的付费档。账号里没有它时，顾问和文案顾问会以退出码 70 报错；用 `agy models` 看自己有哪些模型，把 `--model` 换掉或删掉（删掉就用账号默认模型）。GPT-6.2 的两个模型同理，以你的 ChatGPT 账号能用的为准。

加一个角色：在 `roles` 里加一项，再写一份 `roles/<角色名>.md`，首行以 `# 角色：` 开头。`npm run check` 会核对这些是否对得上。

## 只读是怎么守住的

两层。

第一层是各命令行自己的限制：Codex 用只读沙箱，Antigravity CLI 用 `scripts/agy-read.json` 禁止写文件和执行命令，Claude Code 用计划模式。

第二层是脚本的核对：只读角色运行前后各看一次工作区，有变化就以退出码 4 报错。它看不到“未跟踪文件的内容被改”这一种情况，所以是兜底，不是沙箱。

Antigravity CLI 当只读角色时不能执行任何命令，包括 `git`，只能读文件、搜索和读网页。所以审查角色不要分给它。

## 合并前检查

`npm run check` 先跑 `checks/` 里的检查，再跑测试。

加一条检查：在 `checks/` 下新建 `<名字>.check.mjs`，导出三样东西。

```js
export const name = 'no-console-log';
export const fix = '改用 logger，不要直接 console.log';
export function run() {
  return ['src/a.js:12 用了 console.log']; // 每条违规一个字符串，没有就返回空数组
}
```

加检查时已经存在的违规，可以记进 `checks/debt.json` 先放行：

```json
{ "no-console-log": ["src/a.js:12 用了 console.log"] }
```

账本只许减少：出现账本之外的新违规会报错；账本里的某条已经改好却没删，也会报错。

## 验证情况

以下是在 Windows 上用真实账号跑通的：

| 路线 | 结果 |
|---|---|
| Codex 0.172.0 只读（审查） | 跑通 |
| Codex 0.172.0 可写（执行者） | 跑通 |
| Antigravity CLI 1.5.19 只读（顾问） | 跑通，写文件和执行命令均被拦住 |
| Antigravity CLI 可写 | 没有提供。无人值守时它的命令执行会被拒绝并导致回复为空 |
| Claude Code 只读、可写 | 配置里有，没有实际跑过 |

自动测试用的是假的 agent 命令，覆盖派活脚本和检查脚本自身的逻辑，不调用任何真实模型。

## 和原文不一样的地方

- **规则只写一份**。原文是三份各自完整的规则文件；这里是一份 `AGENTS.md` 加两个引入文件，由检查守着，避免三份改漏。
- **合并和发布默认先问你**。原文是做完直接合并上线。想要那样，从 `AGENTS.md` 的先问清单里删掉这两项。
- **没有做**追加会话和浏览器操控角色。
