# Codex / Claude Code 会话能力对照与 DSH 落点

- 核对日期：2026-12-03
- 方法：只使用官方文档页面（OpenAI ChatGPT Learn / Anthropic Claude Code Docs），先抓取原文再填表；不凭印象补能力。
- 结论先行：DSH 宿主在“单会话内的 agent 控制”上已经很强（followup/steer/inject/cancel/whenIdle、durable inbox、interrupted closer、rewind、compact、approval、subagent、background job），缺的主要是**侧聊容器 + 侧聊到主会话的回传 + 跨重启的侧聊可恢复性**，这三块由本插件补齐；“会话分支/外部队列/跨设备同步”等属于宿主或其它插件的职责，不重写。
- 适用面：Codex/Claude Code 结论以本文件末尾链接的官方文档当前页为准（CLI/Desktop 适用范围已在行内注明）；DSH 列以 0.2.2-rc.5 源码/实测为准；标“M1”的项是待验证契约，不是已成立事实。

## 1. 官方事实摘录

### Codex CLI（OpenAI 官方文档）

- `/side`（别名 `/btw`）：打开一个独立转录的 side chat；主 chat 继续运行；side chat **默认临时**；在启用 `features.tui_workspace` 且有 saved history 的本地全屏会话里，`/side` 可重新打开已有 side chat，`/side <prompt>` 新建；重启 Codex 后可从 sidebar 重新打开已保存的 side chat；side chat 内不能再开 side chat；review 模式下不可用。
- 生成中按 `Tab`：把 follow-up prompt、slash command 或 shell command 排到下一轮；按 `Enter`：把新指令注入当前轮（steer）。
- 空输入连按两次 `Esc`：编辑上一条 user message 并从该点 fork chat。
- `/resume`：从 session list 恢复保存的会话，保留原历史。
- `/fork`：把当前 chat 克隆成新 chat（新 ID），原转录不变；`codex fork` 可对已保存会话 fork。
- `/archive`：归档当前会话，保留转录，可 `codex unarchive` 恢复；`/delete`：永久删除转录、其保存的 side chats、派生的 descendant sessions；运行中或在 side chat 内时 `/delete` 不可用。
- `/compact`：把前面的轮次压成摘要，释放上下文。
- `/model`：切换当前 model（及可用时 reasoning effort）；`/permissions`：切换 approval preset；`/approve`：对 auto-review 拒绝重试一次。
- `/ps`、`/stop`：列出/停止 background terminals。
- `codex queue --thread <id> --message <text>`：向已存在 session 排队一条 text；`--resume` 在未加载时先 resume 再排队。
- `codex exec --ephemeral`：非交互执行时可不保留 session（交互式 side chat 仍默认保存，可重新打开）。
- 审批/沙箱：sandbox mode 与 approval policy 两层；默认 workspace-write + on-request；`/permissions` 可切 read-only 等。
- 官方明确：排队只表示 app-server 接受了 queue item，**不代表 agent 已读/已开始/已完成**（`codex queue` 文档措辞）。

### Claude Code（Anthropic 官方文档）

- `Esc`：中断当前响应/工具调用，保留已完成工作；已排队消息会在下一轮发送。
- `Ctrl+Enter` 或 `Ctrl+X Ctrl+S`：立即发送已排队消息与当前草稿（v2.1.275+）。
- 输入框有文字时连按两次 `Esc`：清空草稿并存入 history（↑ 可召回）；输入框为空时连按两次 `Esc`：打开 rewind 菜单。
- `/rewind`（别名 `/undo`）：自动 checkpoint 每个启动轮次的 prompt 所涉及的**文件编辑**；菜单可“恢复代码和对话 / 只恢复对话 / 只恢复代码 / 从此处 summary / 从此处之前 summary”；checkpoint 随会话保存，resume 后仍可用；保留最近 100 个；Bash 单独改的文件不在追踪范围；subagent 的编辑通常不恢复；外部改动可能丢。
- `Ctrl+B`：把 Bash 命令和 agents 放到后台；`/tasks` 查看运行中的 shells/subagents。
- `/btw`：侧问，**无工具**，只从已有上下文回答，单次回答，不进入主历史；主 agent 工作时可独立运行；终端里是内存 overlay，退出即消失；VS Code 面板版可跨 reload；按 `f` 可 fork 成有完整工具权限的后台 subagent。
- `/resume` / `--continue` / `/branch`（或 `--fork-session`）：恢复、继续、分支会话。
- `/compact`：压缩上下文；`/model` 或 `Option+P` 切模型；`Shift+Tab` 循环权限模式；审批提示支持 comment。
- 官方 checkpointing 文档明确：“rewound messages can return if you exit before your next prompt”，即回退后的持久化有边界，需要在同一会话里继续一次 prompt 才稳定。

## 2. 能力对照表

| # | 能力 | Codex 实际 | Claude Code 实际 | DSH 宿主已有（包/API） | 本插件 | 缺口/结论 |
|---|---|---|---|---|---|---|
| 1 | 侧聊/旁支会话 | `/side` 独立转录、默认临时、可保存后重开；side chat 内不能再开 | `/btw` 无工具单答 overlay；可 fork 成有工具的后台 subagent | **没有侧聊容器**；有 subagent conversation 可嵌右侧栏（`ui-subagent` sidebar-chat） | A/B 提供真 agent 侧聊，原生 Conversation 渲染；多侧聊按 tab 并发 | 插件核心增量；与 Codex `/side` 对齐，且比 Claude `/btw` 多工具 |
| 2 | 中断当前轮 | `Ctrl+C` / `/exit` 等 | `Esc` | `agent.cancel(cause)`；`cancel(...,{keepInbox:true})` 保留队列；`turn/end aborted` | 侧聊与回传都只走 `cancel({kind:'user'},{keepInbox:true})` | 已覆盖；插件禁止超时自动 cancel |
| 3 | 生成中排队 | `Tab` 排队下一轮；`codex queue` 外部排队 | 输入即排队；`Ctrl+Enter` 立即发 | `agent.followup` + durable inbox；QueueDock | 回传“排队下一轮”= `followup`；显示队列计数 | 已覆盖；缺“外部 CLI 排队”等价物（不计划） |
| 4 | 生成中引导 | `Enter` 注入当前轮 | 排队后 `Esc` 可打断再发；无独立 steer 键 | `agent.steer` 在最近步骤注入 | 回传“引导当前轮”= `steer`，仅在主会话 running 时可用 | 已覆盖 |
| 5 | 只加模型上下文 | 无直接等价（有 `/ide` 等） | `/btw` 上下文注入是隐式的 | `agent.inject`（不唤醒，下一 step 可见） | 上下文继承用 `inject`（form `recall`），可见 context 卡 | 已覆盖；需验证自定义 source kind |
| 6 | 取消但保留队列 | `Esc` 后 queued 仍保留 | `Esc` 中断，queued 下一轮发 | `cancel(cause,{keepInbox:true})`；inbox durable | 侧聊“取消本轮”保留队列；中断恢复保留 inbox | 已覆盖 |
| 7 | 回退/重写 | 双 Esc 编辑上一条并 fork；`/fork` | `/rewind`：恢复代码/对话、summary；checkpoint 随会话 | **dsh-rewind-plugin**：原地 rewind + 文件快照；`/compact` | 复用 rewind，不在侧聊重写；回传已认领时提示用 rewind 回退 | 优先复用；插件不重复实现 |
| 8 | 会话恢复/列表 | `/resume`、session picker、`codex resume --last` | `--continue`、`--resume`、history | Session Controller（list/retain/resume）+ Workspace registry；Session 日志 + interrupted closer | 侧聊索引 + `agents.resume`；重启后侧聊可重新打开；主会话恢复走原生 | 插件补“侧聊也能恢复”；主会话已覆盖 |
| 9 | 分支 | `/fork`、`codex fork` | `/branch`、`--fork-session` | `ctx.sessions.fork` / Session Controller fork（复制 inclusive prefix，不带 parentSession） | v1 不新增侧聊分支；P1 可“侧聊结论 fork 成主会话子会话” | 宿主已有；避免重写 |
| 10 | 归档/删除 | `/archive`、`/delete`（连同 side chats/descendants） | `/clear` 新会话；checkpoint 清理；无同款删除 | Workspace `archiveSession/unarchiveSession`；**无内置删除**；已装 `dsh-session-delete-cascade` 补删除 | v1 侧聊只“隐藏索引”；硬删除 M3 显式危险操作；不自动删 | 删除语义要用户确认；P0 禁止自动销毁 |
| 11 | 后台任务 | `/ps`、`/stop`、background terminals | `Ctrl+B`、`/tasks` | `dsh-background-task-engine` + jobs UI | 侧聊内不重写；工具调用走原生 background task；状态在原生 UI | 复用 |
| 12 | 审批/权限 | `/permissions`、sandbox、`/approve` | `Shift+Tab` 权限模式、审批 comment | `dsh-user-approval` + permission presets + 原生审批面板 | 侧聊继承来源会话 approval policy；原生面板在侧栏可见可改 | 复用；需验证 policy 继承 API |
| 13 | 模型/推理切换 | `/model`、reasoning effort | `/model`、`Option+P`、`Alt+T` | `agent.model.current/select`；模型选择 UI | 原生 Composer 的模型选择；侧聊初始继承来源/默认 | 复用 |
| 14 | 上下文压缩 | `/compact` | `/compact`、auto-compact | `compaction-basic` + `/compact` | 原生 Composer 的 `/compact` 在侧聊可用 | 复用 |
| 15 | 子代理 | `/subagents`、delegate | subagents、background subagents、`Ctrl+X Ctrl+K` 停止 | `dsh-subagent` + `ui-subagent` | 不重写；侧聊可让 agent 自行调用 subagent 工具 | 复用 |
| 16 | 会话搜索 | session picker 搜索 | history / 搜索 | `dsh-experimental-session-search` / SQLite 全文 | 侧聊索引只存元数据；需要搜内容时走宿主搜索 | 复用；不建第二套全文索引 |
| 17 | 跨重启的侧聊 | 保存的 side chats 可从 sidebar 重开 | `/btw` 终端版不跨重启；VS Code 面板版可跨 reload | 无侧聊概念；Session 日志可恢复 | 默认落盘隐藏；重启后从侧聊列表重开；索引丢失有恢复策略 | 本插件核心增量 |
| 18 | 侧聊内再开侧聊 | 不允许 | 未定义（overlay 单层） | 无 | 默认禁止从侧聊再开侧聊（防递归）；主会话入口可开多个 | 与 Codex 对齐 |

## 3. 对照结论

1. **“Codex 支持的都要有”不能照单全收**：Codex 的 `/side` 是“独立转录 + 默认临时 + 可保存重开”，Claude 的 `/btw` 是“无工具单答”。用户要的是前者（真 agent），且明确要求工具能力，所以本插件以 Codex `/side` 为基线，同时保留 Claude `/btw` 的“不打扰主会话”体验。
2. **DSH 已覆盖的能力优先复用**：中断/排队/引导/取消保留队列、rewind、compact、approval、subagent、background task、session resume、fork、搜索都有宿主实现或已装插件；本插件只做“侧聊容器 + 回传 + 侧聊恢复”，不重写这些。
3. **真正的缺口**：
   - 侧聊容器（本插件 A/B）；
   - 侧聊 → 主会话三种回传（本插件 C）；
   - 侧聊跨重启可恢复且不销毁（本插件 E/F）；
   - 外部进程向运行中会话排队的等价物（DSH 没有 `codex queue` 同款 CLI；本插件只做 UI 内回传，不承诺外部 API）；
   - 浏览器附件跨重启（宿主限制，所有方案都需重新添加）。
4. **不在本期范围**：跨设备/多窗口实时同步、侧聊分支树、把侧聊内容自动写回主会话历史（必须用户显式动作）、外部 CLI 排队协议。

## 4. 引用

- Codex slash commands：<https://learn.chatgpt.com/docs/cli/slash-commands>
- Codex developer commands（含 `codex queue`、Tab/Enter、双 Esc、`codex resume/fork`）：<https://learn.chatgpt.com/docs/developer-commands>
- Codex approvals & security：<https://learn.chatgpt.com/docs/agent-approvals-security>
- Codex CLI overview：<https://learn.chatgpt.com/docs/codex/cli>
- Claude Code interactive mode（Esc、排队、Ctrl+Enter、双 Esc、`/btw`、后台任务、模型切换）：<https://code.claude.com/docs/en/interactive-mode>
- Claude Code checkpointing（`/rewind`、checkpoint 边界）：<https://code.claude.com/docs/en/checkpointing>

> 注：Codex 文档中的“queued 只代表 app-server 接受”是官方措辞；本插件不复刻这个歧义，回传 UI 会区分“已排队/已被认领/已进入本轮”。
