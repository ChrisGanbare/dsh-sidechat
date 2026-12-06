# 验收计划、失败模式表与回归套件

- 原则：**不伪造成功**。任何“通过”必须有真实退出码、产物或断言；工具受理、转后台、0 错误卡片、页面能打开都不算完成。
- 环境：Windows Desktop，DSH 0.2.2-rc.5，profile `desktop`，`DSH_HOME=D:\dsh\home`，已装 `dsh-claude-style@0.22.6`（换肤，验收必须带它）、`dsh-btw@0.1.3`（并存）、`dsh-rewind-plugin` 等。
- 安装前必须征得用户同意；安装/卸载通过 `plugin_manager`，不手写 profile 的 `package.json` / `cordis.patch.yml`。

## 1. 验收矩阵（A–F）

### A 划词侧聊

| 项 | 内容 |
|---|---|
| 演示步骤 | 主会话有已完成的 assistant 文本 → 鼠标划选 → 菜单出现「引用文本 / 侧栏提问」→ 点「侧栏提问」→ 右侧栏出现侧聊 tab，选中文本已进入侧聊输入框 → 用户补问题并手动发送 |
| 机器断言 | ① 菜单容器出现且含两个可聚焦按钮；② 主会话 `user/message` 数不变、无 `turn/start`；③ 右侧栏 tab kind=`sidechat`、resource 地址含新 sessionId；④ 侧聊 Composer 的 `data-composer-quote` 存在（或 draft 文本以 `>` 开头且包含选区原文）；⑤ 主会话仍处于前台（`sidebarRight.mounted` 未切走） |
| 键盘 | Tab/Shift+Tab 在菜单内移动，Enter 触发，Esc 关闭并把选区留给用户；无鼠标可用 |
| 卸载恢复 | 停用插件并重启后，原生「引用」按钮恢复，点击插入引用正常；侧聊 tab 消失 |
| 失败判据 | 主会话被切走/自动发送/多出消息；菜单缺失；侧聊输入框为空；卸载后原生引用失效 |

### B 直达侧聊

| 项 | 内容 |
|---|---|
| 入口（至少两种） | ① 输入框工具行「侧聊」按钮（`conversation.input.left` 或 `right`）；② 会话头动作按钮（`conversation.session.header.actions`，id 自取）；③ 快捷键（`ctx.shortcuts.register`，默认 `Mod+Alt+B` 之类，避开已有绑定）；④ 可选 `/aside` 斜杠命令（Host `ctx.commands.register`，P1） |
| 演示步骤 | 不划词，点按钮/按快捷键 → 新侧聊 tab；连开两个 → 两个独立 tab，各自 sessionId 不同；主会话不切换、不发送 |
| 机器断言 | ① 新 session 的 `header.parentSession` 未设置（普通 root）；② 不属于任何 workspace（左侧目录 `sessionIds` 不变）；③ **`sessions.list.ids` 不含该侧聊 id，但 `byId` 含**（A 方案目录过滤生效）；④ 两个 tab 的 resource 地址不同；⑤ 主会话事件数不变；⑥ 左侧目录行数不变 |
| 状态 | tab 标题显示来源标题 + 序号；侧聊工具栏显示「空闲 / 生成中」；主会话忙时直达仍可开新侧聊 |
| 失败判据 | 侧聊出现在左目录；开第二个把第一个顶掉；主会话被切走；快捷键冲突导致原生功能失效 |

### C 反向回传

| 项 | 内容 |
|---|---|
| 选中 | 侧聊内划选 assistant 文本（原生 text-interaction 槽位）；工具栏也提供「回传最后一条回答」作为无选区入口 |
| 形态 1：插入主会话草稿 | 主会话 Composer 出现引用/文本；**不自动发送**；主会话事件数不变；焦点回主输入框 |
| 形态 2：发送到主会话（下一轮） | 主会话空闲 → `followup` 起新轮；忙 → 排队下一轮；来源标记可见（`> 来自侧聊《标题》` + MessageSource `sidechat`）；重复点击同一内容只投一次；未认领时可「撤回排队」 |
| 形态 3：排队 / 引导 | 主会话 running 时「引导当前轮」可用 → `steer`；空闲时该动作禁用或明确改成「发送」；被认领后提示“已进入本轮，无法撤回” |
| 机器断言 | ① 主会话新增恰好一条 user message（重复点击不增）；② source kind / 可见前缀断言；③ `agent.inbox` 中 nextTurn/nextStep 与 UI 的“已排队”一致；④ 撤销后 inbox 无该 id；⑤ 已认领时撤销返回不可撤回而不是静默失败；⑥ 侧聊删除不影响已投递消息 |
| 失败判据 | 重复投递；主会话忙时丢消息；排队状态与 inbox 不一致；来源标记缺失却声称有；撤销静默失败 |

### D 真 agent

| 项 | 内容 |
|---|---|
| 工具 | 侧聊内让 agent 调用真实工具（读一个临时文件 / 列目录），出现工具卡片与结果；不是裸 LLM |
| 流式 | assistant 文本逐段出现（原生流），不是整段一次性 |
| 多轮 | 侧聊内连续两轮，历史保留；刷新/切 tab 后仍在 |
| 上下文 | 模式「无 / 最近完成轮次 / 全部」可切；侧栏顶部显示来源与模式；注入内容以 context 卡可见；模型确实看到（提问“我上一条问的是什么”对照） |
| 模型/权限 | 原生 Composer 的模型选择器可见可改；审批面板在侧栏可见；侧聊继承来源会话的 approval policy（M1 验证） |
| 失败判据 | 侧聊只能文本问答、无工具；流式缺失；模型切换无效；权限不可见或越权 |

### E 韧性（P0，逐条）

| # | 场景 | 机器断言 | 证据 |
|---|---|---|---|
| E1 | 慢轮次 > 阈值（stub LLM 延迟 180s） | 120s 时 UI 出现“本轮等待超时，agent 可能仍在后台运行”；`agent.status==='running'`；**无 cancel**；点“继续等待”后 180s 结果出现在转录；会话仍可继续发送 | host-check 日志 + UI 截图 + 事件时间线 |
| E2 | 传输断线（刷新页面/重启 webview） | 重新打开侧聊后历史完整；运行中轮次继续/补全；无“请关闭清理”类文案 | 截图 + session 事件数 |
| E3 | 进程中途退出（kill Electron） | 重启后侧聊可打开；最后 turn 显示“已中断（进程退出）”；提供「继续这一轮 / 重新发送这条」；继续后成功新轮；历史条数单调不减 | 进程重启脚本 + 日志 |
| E4 | 模型请求错误（stub 500） | `turn/end reason=error`；红色错误卡片显示 provider/code；可“重试本轮”；不是“超时”文案 | host-check + UI |
| E5 | 用户主动取消 | `turn/end reason=aborted{kind:'user'}`；队列保留；可继续；不是 failed 会话 | host-check + UI |
| E6 | 四类失败区分 | 四场景的 UI 文案/颜色/按钮集合两两不同；不存在合并的“发送失败” | 截图矩阵 |
| E7 | 关闭正在运行的 tab | close handler 阻止关闭并提示；tab 保留；会话不被销毁 | UI 断言 |
| E8 | 插件卸载/禁用时正在运行 | cancel hook + dispose；日志保留；重装后可 resume，不丢已完成事件 | 卸载/重装脚本 |
| E9 | 回归：无删除调用 | 代码 grep 无 `rm(`/`unlink`/`deleteSession` 针对 session 根目录；host-check 记录无删除 | grep 报告 |

### F 无痕与保存

| 项 | 内容 |
|---|---|
| 关闭 tab | 默认保留会话；侧聊列表可重开；目录过滤生效时左目录仍不显示（过滤不可用则按 M1 退路显式提示，不静默污染） |
| 重启 | 侧聊列表从索引恢复；打开时 `agents.resume`；缺日志标记 `lost` 不删除 |
| 保存到来源 Workspace | `workspace.attachSession(id)` 成功；左侧目录出现该会话；从目录打开正常；侧聊 tab 仍可开 |
| 隐藏/移除 | 只从侧聊列表隐藏；日志保留；README 说明 |
| 硬删除 | v1 不做自动删除；M3 如做，必须空闲 + 二次确认 + 失败保留恢复记录；不纳入 P0 验收 |
| README | 写清“隐藏 ≠ 删除”“磁盘位置”“附件限制”“如何彻底清理” |

## 2. P0 六条硬指标的验收映射

| 第 2 节硬指标 | 验收用例 | 通过条件 |
|---|---|---|
| 1. 超时/断线只终止传输等待 | E1/E2 | 会话状态不变、可继续发送；无销毁文案 |
| 2. 四类失败分开 | E4/E5/E6 + E1/E3 | 四类 UI 与恢复动作不同 |
| 3. 超时后保留完整转录/草稿/横幅/四动作/后台补结果 | E1 | 四按钮可点；180s 结果落进转录；草稿还在 |
| 4. 重启/崩溃恢复 + 继续/重发 + 草稿/队列/附件引用 | E3 + F | 中断横幅、继续/重发成功；草稿/队列断言；附件提示 |
| 5. 主会话不丢输入/排队/附件/工具结果标注 | 主会话场景（见 §4.4） | inbox、草稿、interrupted 文案断言 |
| 6. 可自动化回归：慢轮次、进程退出 | `node --test` + host-check + restart-sim | 退出码 0；断言日志 `ok:true` |

## 3. 回归套件

### 3.1 纯逻辑单测（不需要宿主）

`tests/state-machine.test.mjs`：
- 事件流：`turn/start` → assistant chunks → 120s 无事件 → 断言 `slow`、按钮集合、无 cancel。
- `turn/end completed` → `idle`；`turn/end error` → `error`；`aborted{user}` → `cancelled`。
- 重启：最后 turn 无 end → `interrupted`；`resume` 后 closer → `idle`。
- 索引：损坏 JSON → 备份 + 空索引；`lost` 不删除；`promoted` 对账。
- 回传去重：同 key 两次 → 一次投递；撤销：pending 可删、claimed 不可删。

`tests/context.test.mjs`：
- `recent` 只取最后完成轮次；`all` 截断标记；`none` 空注入。
- 超限字符/ token 截断不破坏结构。

`tests/validate.test.mjs`：
- RPC payload：非法 sessionId、超长文本、未知 method、缺字段 → 结构化错误。
- 版本探测：缺服务 → `CAPABILITY_MISSING`，不抛崩溃。

### 3.2 真实 Cordis host-check

`tests/host-check.cjs`，用 `DSH_NODE_EXECUTABLE --expose-internals` 跑：

```powershell
& $env:DSH_NODE_EXECUTABLE --expose-internals 'D:\Tools\dsh-sidechat\tests\host-check.cjs' $env:DSH_INSTALL_DIR
```

覆盖：
1. 真实 `Context` + `session-persistence-jsonl` + `agent-loop` + 本插件 Host 加载。
2. 创建一个隐藏侧聊：`agents.create` 成功；不在任何 workspace；`sessionPersistence.stat` 存在。
3. 预设/模型/审批继承断言。
4. 上下文注入：`inject` 后事件/历史包含 recall 文本；`none` 不包含。
5. 慢轮次：stub LLM 延迟 180s；120s 时插件状态为 `slow`，agent 仍 running；继续等待后完成。
6. 进程退出模拟：dispose 宿主上下文 → 新 Context 重新加载 → `agents.resume` → 最后 turn 被 `interrupted` 闭合 → 再 `followup` 成功；历史条数不减。
7. promote：`workspace.attachSession` 成功；workspace `sessionIds` 包含；`detach` 后移除。
8. 断言输出 `ok:true`；任一失败 exit 非 0。

> 注：stub LLM 通过注册一个测试用 provider/adapter 实现；若宿主适配层不允许第三方注册测试 adapter，则用 `agent/request-error` + `agent/pre-request`？——M1 先验证可用接缝；不可用则退化为“事件注入 + 状态机”，并在验收报告如实标注“未覆盖真实模型请求”。

### 3.3 进程级重启模拟

`tests/restart-sim.mjs`（用 Node 从 PATH 跑纯脚本；需要宿主时用 Electron-as-Node）：
- 子进程 A：加载 Host，创建侧聊，启动慢轮次，写 `ready` 标记；父进程 5s 后 `taskkill`/`child.kill('SIGKILL')`。
- 子进程 B：同一 `DSH_HOME` 重新加载，断言恢复；输出 JSON 证据。
- 父子进程退出码、临时目录、证据文件路径都记录到 `artifacts/`。

### 3.4 UI e2e（真实 Desktop）

- 安装 bundle → 重启 Desktop → 用 chrome-devtools MCP 连接现有 GUI。
- 场景：A 划词 → 侧栏 → 发送；B 按钮/快捷键；C 三回传；D 工具/模型；E 慢轮次/重启；F 关闭/重开/保存。
- 每个场景截图 `artifacts/ui/<scenario>.png`，并断言 DOM（tab、菜单、quote 节点、横幅按钮、错误卡片）。
- 带 `dsh-claude-style` 皮肤跑；再切一次默认皮肤，确认对比度/不裁切。
- 桌面宽度 1440/1280，侧栏窄宽度/全屏；键盘焦点可见；中文/英文；`prefers-reduced-motion` 下无动画。

### 3.5 卸载/回滚验收

- `plugin_manager remove_bundle`（经用户同意）→ 重启 → 原生「引用」按钮、输入框、会话头、快捷键恢复。
- 侧聊 tab 不再出现；主会话功能无残留在途请求。
- 重装后索引/日志仍在，可恢复侧聊（验证不删数据）。

### 3.6 原故障基线与竞态

- **btw 基线（D2 前置）**：在隔离环境（不改用户 btw 的交付副本或临时 profile）记录版本、入口、实际分支；串起 120s 定时触发、`output.abort`、`state=failed`、`agent.cancel`、转录可读性、同会话第二次发送。审计流缓冲/取消/close/写入失败/退出路径，分别标记“已证实/待查”；不把注释当全部证据。
- **受控慢轮次**：先证明真实 Desktop 可接入受控 provider；用实际 120s 和 >180s 的同一轮，核对横幅、无 cancel、最终完成事件、重连后按同一 turn ID 核验。若接不进，用实际支持的慢工具覆盖长轮次生命周期，模型静默/500 分支保留“未验证”；缩短阈值的单测只证明状态逻辑。
- **真实退出**：固定 Windows Desktop、profile、进程关系；等到可重读的 `turn/start` 后终止正确的 Host；确认旧 writer 释放；重启核对 cold read 合成 `interrupted` 与 resume 写入 closer、无重复起轮、历史单调；“继续”和“重发”用独立样本。
- **竞态**：回执丢失、双窗重复回传、steer 时目标轮结束、撤回与认领同时、resume 遇现有 writer、索引替换失败、attach 后崩溃；每个测例核对副作用次数与对账后的状态；E9 同时观测删除入口和日志可读性。

## 4. 失败模式表（FMEA）

| # | 失败模式 | 触发 | 影响 | 检测 | 缓解/测试 |
|---|---|---|---|---|---|
| 1 | 宿主 API 契约变化 | DSH 升级 | 插件崩/菜单消失 | 版本探测；启动日志 | fail-closed；不改原生；`engines.dsh` 先锁精确 `0.2.2-rc.5`，探针后校准 |
| 2 | 未挂 Workspace 的 Session 仍出现在「未分组」 | 宿主目录实现（已确认：`ungroupedMemberIds = list.ids - workspace.sessionIds`） | “不污染目录”失败 | M1 真实 UI 断言 | A 客户端 `sessions.list.ids` 过滤；失败则 B origin subagent + 自定义 composer，或 C 归档+gate 旁路，或 D 明确告知用户；不静默降级 |
| 2b | 目录过滤破坏侧聊自身渲染 | 过滤了 `byId` 或 summary | 侧聊空白/phase 错 | M1 断言 `byId` 保留 | 只过滤 `ids`，保留 `byId`；过滤层放 seam；卸载恢复 |
| 3 | `quote` 槽位抢占不生效 | Slot 优先级语义变化 | 菜单不出现 | M1 两种注册顺序测试 | 优先只替换 `quote` 渲染；自有 opener 仅在原生缺失且无冲突时；第三个 opener 先 open 则 A 记未满足 + 直达入口 |
| 4 | 菜单抢占导致原生引用失效 | 我们的组件 bug/卸载异常 | 引用功能丢失 | 卸载测试 | 组件内保留原生 insertQuote；effect 清理；优先级仅在挂载期 |
| 5 | 自定义 MessageSource 被格式校验拒绝 | 宿主校验闭集 | 回传失败 | M1 host-check | 退回 `{kind:'user'}` + 可见前缀；不伪造来源 |
| 6 | 索引损坏/丢失 | 断电、磁盘错误 | 侧聊列表空 | 读取校验 | 备份 corrupt 文件；不删日志；可写 marker 时重建 |
| 7 | resume 失败（writer held/corrupt） | 其它实例/坏日志 | 打不开 | RPC 错误码 | 只读查看 + 重试；不删除；提示关闭其它 DSH |
| 8 | 重复回传 | 双击/RPC 超时重试 | 主会话重复消息 | 持久化 `opId` 去重 | 每次操作唯一 opId，重试复用；索引记录；并发只投一次；未知不自动重试；显式重发用新 opId |
| 9 | 回传时主会话忙却标成 steer | 状态快照过期/目标轮结束 | 语义错 | Host 返回 targetTurn/终态 | Host 校验 targetTurn 才提供 steer；否则 v1 移除 steer，改排队；空闲调用不得标 steer |
| 10 | 关闭运行中的侧聊销毁轮次 | 用户点关闭 | 内容丢失 | close handler | 抛错保留 tab；只提供“停止并关闭”显式动作 |
| 11 | 插件卸载时正在跑 | 停用/更新 | 轮次被取消 | E8 | 日志保留；重装 resume；不删索引 |
| 12 | 附件重启后丢失 | 宿主限制 | 用户以为丢内容 | E3/F | UI 明确提示“附件需重新添加”；文本/引用保留 |
| 13 | 上下文过长撑爆窗口 | 全部模式 | 模型请求失败/截断 | token/字符预算 | 截断 + 标记 + 提示；默认最近 1 轮 |
| 14 | 侧聊 tab 指向已删/丢失 Session | 外部删除 | 空白/报错 | resource error | 显示 `lost` 状态；不崩溃；提供移除记录 |
| 15 | 多插件 tab id/kind 冲突 | 与 btw 等共存 | 注册抛错 | 启动日志 | id 全局唯一（包名）；kind `sidechat`；失败不注册 |
| 16 | RPC 通道未注册 | Host 服务缺失 | 按钮无效 | 启动探测 | Client 显示不可用原因；不阻塞主界面 |
| 17 | 快捷键冲突 | 与已有命令重叠 | 原生快捷键失效 | 注册抛错/冲突检查 | 使用不冲突默认值；失败则只保留按钮入口 |
| 18 | claude-style 皮肤下对比度/裁切 | 换肤 | 可读性差 | 截图/DOM 尺寸 | 只用 theme token；窄宽度换行；不固定像素宽度 |
| 19 | Windows 路径/编码问题 | 中文路径、CRLF | 索引/文本坏 | 单测 + 实测 | UTF-8 无 BOM；路径用 Node path；不手写 PS5.1 文本 |
| 20 | 宿主进程退出时索引写一半 | 断电 | 索引损坏 | 启动校验 | 临时文件 + rename；corrupt 备份 |

## 5. 证据与“不伪造”规则

- 每个验收项记录：命令、开始/结束时间、退出码、stdout/stderr 摘要、产物路径（截图/JSON/日志）。
- 工具“受理/转后台”不算完成；必须追到同一 job 终态；被 kill 的进程要记录信号/退出码。
- UI 断言必须来自真实页面 DOM/截图；不能只凭“插件已加载”。
- codex 复核必须保存其原始结论（PASS/FAIL + 阻塞项）；FAIL 必须修订后复跑。
- 若宿主限制导致某项无法覆盖（如浏览器附件跨重启），在验收报告中写“未验证/宿主限制”，不写成通过。

## 6. 安装、回滚与共存

1. 用户确认设计后，M2 完成才安装；安装前再确认一次。
2. `plugin_manager install_bundle`，spec `link:D:\Tools\dsh-sidechat`；等待 `application: applied`；重启 Desktop。
3. 验收期间 btw 保持启用；若两者入口冲突，先停用 btw（需用户同意），不卸载。
4. 验收通过并试用一周后，用户决定是否停用/卸载 btw。
5. 回滚：`plugin_manager remove_bundle` 或插件页卸载 → 重启 → 原生菜单/输入/会话头/快捷键恢复；侧聊日志按 README 说明保留或手动清理。
6. 不改 DSH 安装目录；不手写 profile 文件；不覆盖用户的其它插件配置。

## 7. 版本与 fail-closed 检查清单

- `package.json`：`engines.dsh: "0.2.2-rc.5"`（探针验证宿主匹配规则后再决定是否放宽）；`dsh.bundle.patch`；`dsh.client.inject` 列表准确。
- 安装前 `node --check` 所有 Host/Client 文件；`package.json` JSON 解析；patch YAML 可解析。
- 启动探测失败路径单测：缺 `sidebarRightTabs`、缺 `uiConversation`、缺 `conversation.content` 各一次，断言“不注册、不抛、主界面正常”。
- 版本不匹配时插件页显示原因，不激活半套 UI。

## 8. 验收报告模板（最终交付）

```
版本：dsh-sidechat x.y.z / DSH 0.2.2-rc.5
环境：Windows Desktop，profile desktop，claude-style 0.22.6
结论：A/B/C/D/E/F 逐项 PASS/FAIL/未验证
证据：artifacts/ 下命令日志、host-check.json、重启脚本输出、截图
P0：六条逐条 PASS/FAIL + 证据
codex：设计/实现/验收三次复核原文与结论
未验证/限制：附件跨重启、on-demand、硬删除等
回滚：已验证/未验证
```

## 9. 每次候选必跑的高频 Desktop 回归

在隔离原生 Desktop 使用合成来源、测试子会话和本地模型适配器。记录实际加载的 Host / Client 指纹、来源 ID 和子会话 ID。每项保留可见界面及断言，截图同时包含主输入区和侧边输入区。坐标使用 CSS px，检查边缘差绝对值不超过 1 px。

| 操作 | 预期与取证 |
| --- | --- |
| 从主输入区新建 | 点击可见入口并输入，发送前模型调用增量为 0。576 px 右栏中，首问权限项左缘对齐加号，最右状态项右缘对齐发送按钮。首问明确显示发送时确定。 |
| 发送首问 | 原位出现首问答复，原生子会话 ID 与来源索引一致，目标模型调用 1 次。 |
| 在原侧边聊天追问 | 同一子会话收到原消息并呈现答复，模型增量 1 次，来源增量 0 次。对照首问复测追问状态行两端。 |
| 通过选区气泡加入来源草稿 | 在来源预置未发送正文，鼠标选择侧边聊天答复片段，点击「加入主会话草稿」。在来源编辑器核对原文和可见引用，模型增量 0 次。 |
| 关闭标签并找回 | 从原来源的「侧边聊天记录」打开，子会话 ID 和已有答复保持一致。打开操作模型增量 0 次。 |
| 300 px 侧栏中停止本轮 | 首问与追问的折叠状态入口左缘对齐加号，展开可读权限、模型和上下文。生成中直接点首层「停止本轮」，原生当前轮记录用户停止。按原消息 ID 核对已排队追问自动续跑，每条仅一次，同源主会话增量 0 次。 |
