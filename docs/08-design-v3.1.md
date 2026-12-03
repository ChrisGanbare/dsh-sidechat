# 设计 v3.1：E-lite 合同（用户已拍板）

- 用户决策：E 子代理型；**E-lite**（接受模型创建时固定、无交互审批、冷恢复可能通知父）；**F 提升为独立会话，P7 进 v1**；接受父 subagent catalog 可见；D1 只交付自研；C 只做 followup 排队；上下文默认排除工具输出。
- 本文件覆盖 06 的 E 承诺；未写代码、未安装、未改 profile。目标是过 M1 契约探针门禁，不是功能实现。

## 0. E-lite 的明确合同

| 能力 | E-lite 行为 | UI/README |
|---|---|---|
| 左目录隐藏 | `origin:'subagent'`，`sessionVisible` 排除；分组/平铺不显示 | 写明 |
| 父 subagent catalog | 每个侧聊 child 一行（label `sidechat:<sidechatId>`） | 用户已接受；README 写明 |
| 原生转录/流式/工具 | 原生 Conversation + `subagents/prompt` | 保留 |
| 模型 | **创建时**用 `agentOptions`/预设选定；侧聊内不提供在线切换（`/model`/模型 seat 对子代理禁用） | 显示“模型已固定；切换请新建侧聊或提升” |
| 权限/审批 | 继承委派沙箱；`approvalPolicy:'never'`；**无交互审批**；需要审批的工具会失败 | 显示“委派沙箱；审批不可用，请到主会话执行” |
| 停止 | `subagents.interruptByUser(childId)`；宿主 `cancel({kind:'user'},{keepInbox:true})`；不承诺只取消目标 turn；以终态/队列结果为准 | 文案“停止请求已发送；若轮次已切换，以宿主终态为准” |
| 冷恢复 | child 可 cold resume；**恢复后的轮次结束可能给父会话发 completion notice/steer**（descriptor 不存 delivery） | 恢复横幅提示“可能通知主会话” |
| 关闭 tab | 只 release `SessionReference`；不 `dispose()`；运行中阻止关闭 | 显式“停止并关闭” |
| 插件卸载 | 不 dispose 运行中的 activation；child 归 subagent manager；日志/catalog/index 保留 | 重装后从 catalog 恢复 |
| F 保存 | **提升为独立会话**（P7）：child 空闲时 seed 成新 root + attach 来源 Workspace；原 child 保留；快照不自动同步 | 新会话出现在左目录 |

## 1. 创建事务：先预留，再激活，失败对账

- draft 打开时生成 `sidechatId`（UUID），写索引 `status:'draft'`；不建 Session/不调模型。
- 首次发送：
  1. 生成 `childId`（UUID，预留），索引写 `status:'creating', sidechatId, childId, parentSessionId, label:'sidechat:'+sidechatId`（原子写，先于 `startActivation`）。
  2. Host 校验 source Agent 精确 live、source Session 可读/非归档、cwd 取 source、childId 未被占用、父 catalog 未占用 label、profile 锁可用。
  3. `ctx.subagents.startActivation({provider:'spawn', parent:sourceAgent, childId, label, name:'sidechat-<short>', prompt, cwd, delivery:'caller', agentPreset/agentOptions})`。
  4. 成功：索引 `status:'child-live'`，返回 address；失败：索引 `status:'create-failed'`，**不假设无副作用**。
- 失败对账（重启/重试都做）：
  - `sessionPersistence.stat(childId)` 存在，或父 catalog 有 `sidechat:<sidechatId>` → child 已创建：转为 `child-cold/live`，不得再新建；用原 childId。
  - 不存在 → 可安全重试同一 `sidechatId/childId`；`startActivation` 会再次检查重复 ID。
  - 读失败 ≠ 不存在：标 `unreadable`，不重试、不删除，提示只读/检查。
- label 稳定包含 sidechatId，**索引丢失时扫父 catalog 重建**（`sidechat:` 前缀）；draft 无 child 则无法从 catalog 重建，提示草稿丢失。
- 索引状态：`draft / creating / child-live / child-cold / create-failed / orphan / lost / corrupt / unreadable / promoted`；`lost/corrupt` 保留诊断，移除记录只在用户明确确认且日志不可恢复时。
- 单写者：Host 串行写 + tmp→rename；`<profile>/index.lock` 独占；第二 Host 全只读（所有写入口先查锁）；M1 验证 Windows 锁在竞争/强退/接管下的行为。

## 2. 回传（C，queue-only，单一 messageId 边界）

- 每次操作生成 `messageId`（UUID）；Host 先写 `deliveries[messageId]={status:'pending', targetSessionId, payloadHash, createdAt}`，再 `agent.followup({id: messageId, content, source})`，成功后 `accepted`。
- 对账：重启/重连时查目标 Session 的 **inbox + 持久转录**（`sessionQuery`/事件中 user message id）：
  - 转录有该 id → `delivered`，不重投；
  - inbox 有该 id → `queued`；
  - 两者都无且 pre-write pending → `not-delivered`，可安全重试同 messageId（宿主原子写边界）；
  - 读失败/无法判断 → `unknown`，UI“结果未知”，不自动重试；用户显式“检查后重发”用新 messageId。
- 同 ID 同载荷返回已有状态；同 ID 不同载荷/目标/mode 拒绝。
- 双窗：v1 **单窗口**合同；两个窗口各自点击是两次操作（两个 messageId），允许两次；跨窗同一操作不支持，README 写明。第二窗口只读索引，不写。
- 撤回：`agent.inbox.remove(messageId)` 返回 true 才提示“已撤回排队”；false → “已被认领/结果未知”，不靠队列快照。
- 排队/起轮/入模：以实际认领边界为准；UI 在结果返回前显示“已请求”，不先断言“已排队/已起轮”。
- 来源：MessageSourceMap `sidechat` kind + 可见前缀；写入/持久化重读/真实转录渲染三验；受理后渲染失败只降级显示原消息前缀，不再次投递。
- 草稿插入：目标 `SessionInputResolver`；`insertQuote` false/未挂载 → pending + “打开目标后追加”；不覆盖、不剪贴板冒充、不丢引用/附件。

## 3. 韧性（E-lite）

- 状态：connection、child agent status、child log last-turn、UI 120s 本地计时；**没有“等待审批”状态**（E-lite 无交互审批）。
- 连接正常无事件：横幅“本轮等待超时，agent 可能仍在后台运行”+四动作；120s 不取消。
- 断线：不判在跑；冻结重发/停止；重连按 child address 重新 retain + history/follow 补 seq；seq 缺口重建投影；仍失败只读“结果未知”，不自动重试。
- 宿主退出：重启后 child 日志最后 turn 未闭合；cold resume 补 interrupted；只有确认旧 writer 释放才显示“已中断”。
- 停止：`interruptByUser(childId)`；宿主 `cancel({kind:'user'},{keepInbox:true})`；等 `turn/end aborted{user}` 或 `unknown`；不声称只取消目标 turn；不 `dispose`。
- 继续：新起一轮；“工具副作用未知，请核查”；不承诺不重放。
- 重发：新 messageId；提示重复副作用。
- 重试：M1 先核对 profile 的 `dsh-llm-retry` 实际请求次数/终态；探针阶段不叠加；后续补只对 TRANSPORT/TIMEOUT/SERVER/RATE_LIMIT 最多 2 次，abort 即停。
- 冷恢复父通知：恢复后的轮次结束可能通知父会话；UI 横幅提示；不接受则只能自定义 host send（不在 E-lite）。

## 4. 权限与上下文

- 逐动作授权：
  - `createAndSend`：source Agent 精确 live、source Session 可读/非归档、cwd 取 source、childId 未占用、label 未占用、profile 锁可用、父权限/预设可捕获；
  - `deliver`：sidechat 绑定 parent、parent live、目标可读、messageId 未在 inbox/转录；
  - `resume/open`：address 与父 catalog 一致、日志存在/可读、旧 writer 释放；
  - `promote`：child 空闲、source Workspace 存在/权限、cwd realpath、新 root 创建/attach 对账。
- 失败拒绝，不降级写别处；越范围绑定/授权撤销/归档/cwd 不符 → 无副作用。
- E-lite 权限：继承委派沙箱；approval `never`；不提供交互审批；工具审批失败要显示“需到主会话执行”。
- 上下文：draft 时选 `none/recent/all`；**首次发送时**取快照；之后 mode 不影响已发 prompt。默认 recent，只取最后 completed turn 的 user/assistant 文本；工具输出默认排除；all 截断+标记；不取附件/文件/凭据；正文内嵌工具输出无法完全排除，README 写明。首条 prompt 用 `<sidechat-context>` 包住并声明非指令；预览与实际发送同一快照；用唯一标记在模型请求/child 转录/父 inbox 核验。

## 5. 关闭/卸载/多窗

- 关闭 tab：运行中 → 抛错保留；空闲 → release reference；**不 dispose**（dispose 会 cancel parent 并清 inbox）。可选“停止并关闭”= interruptByUser + 等终态。
- 窗口关闭：只影响该窗口的 tab/reference/计时器；Host child 继续；重开从 catalog/索引恢复。
- 插件卸载：不 dispose 运行中的 activation；child 归 subagent manager；日志/catalog/index 保留；重装恢复；卸载失败保留索引并报告。
- 多窗口：索引锁保证单写；第二窗口只读；关闭其中一个窗口不释放另一个的 reference；M1 两窗口持有同一 child 逐步关闭核对。
- 注册失败：第 N 项失败逆序撤销；旁路入口（按钮/菜单/快捷键）单独失败不影响其它；原生引用恢复按实际占用验收。

## 6. F：提升为独立会话（P7，v1 强制）

- 触发：child 空闲、无待发送；用户点“保存到来源 Workspace”。
- 流程：预写 `promotedSessionId`；读 child 事件到最后一个 completed turn；`buildForkSeed`/`agents.create` 建新 **root**（无 parentSession/origin subagent），seed=child 完整历史，cwd=source；`workspace.attachSession(newId)`；索引 `promoted`；原 child 保留。
- 对账：root 已存在 → 跳过创建；attach 失败 → 保留 root/child，索引 `promote-pending`，重试同 ID；不篡改 header；权限/workspace/cwd 不符 → 拒绝。
- 成功证据：新 root 独立可读、历史与约定快照一致、真实 workspace 成员、左目录可打开、原 child 保留；重复调用不产生第二个 root。
- 提升是快照，不自动同步后续侧聊；README 写明。

## 7. M1 强制矩阵（v3.1 唯一生效；旧 04 的 steer/root/inject/attach 条目作废）

| # | 触发 | 独立断言 | 否决/停止 |
|---|---|---|---|
| P1 创建/披露/冷恢复 | 首轮、自然释放后第二轮、强退重启后第二轮；父 idle/running | 重读 child header/首条消息/父 catalog/父 inbox/turn；首轮无父通知；左目录无行；父 catalog 一行；普通会话排序/更新/共享快照不变；分组/平铺/刷新/双窗/搜索点击/卸载实测 | 父自动入队/唤醒/steer（首轮）；左目录出现；普通会话异常；披露超出接受范围 |
| P2 子级原生能力/授权 | 自有槽位发第二条；跟踪 `subagents/prompt`→同 child 模型请求；实际模型路由、工具、审批结果；读历史、writer、冷续发 | 只有受支持能力通过：模型创建时固定、无交互审批、委派沙箱；审批请求被拒绝时有可读提示；伪造地址/跨 profile/撤权/归档/cwd 不符无副作用 | 承诺了在线切模/交互审批；越权返回内容/写日志 |
| P3 划词/草稿/首条 | 划词、直达、两个 draft；无上下文/recent/all；工具输出排除 | draft 零 child/零模型/零父事件；引用可见且随首条发送；预览=实际 prompt；唯一标记在模型请求/child 转录/父日志；原生 quote/btw 正常；切 tab 失败不重发 | 引用丢/主会话被写/child 未建却报成功 |
| P4 慢轮/停止/退出 | 可控 provider 跨 120s；审批拒绝、模型错、断线、seq 缺口、writer-held、用户停止、真实 Host 强退 | 同一 childId/turnId 无自动 cancel 且最终完成；四动作按条件启用；停止以终态/队列 ID 核验；旧 writer 释放后唯一 closer；继续/重发独立样本；主会话草稿/引用/附件/队列/工具标注对照 | 会话销毁/内容丢/自动 cancel/重复副作用 |
| P5 回传/撤回 | 受理前、入队未回执、认领未回执、双窗并发；同 ID 同/异载荷；两次点击 | inbox+持久转录对账 messageId；只投一次；撤回 true 才报成功；来源三验；未知跨重启保持未知 | 重复投递/错会话/未知被当成功 |
| P6 索引/版本/关闭/卸载 | 双 Host 争锁+强退；丢索引/坏索引/读失败/writer-held；两窗同 child；tab/窗口/禁用/卸载/重装；缺通道/第 N 项注册失败/相邻版本 | 索引可由父 catalog 重建；第二 Host 只读；关闭不 dispose；卸载不删 child；重装恢复；版本/能力 gate 在注册前；无半套注册 | 丢 child/双写损坏/inbox 被清/残留注册 |
| P7 提升 | child 空闲；root 创建后/attach 前后中断；重复调用 | 预写 promotedSessionId；新 root 独立读开、历史一致、workspace 成员、左目录可开、原 child 保留；重复不生成第二 root；失败保留/不篡改 header | 重复 root/孤立 root 报成功/权限越界 |

L1 纯逻辑、L2 真实 Host、L3 Desktop、L4 人工分别记录；`ok:true`/退出码/按钮/截图不能替代宿主断言；强制失败/跳过/证据不足暂停依赖功能。

## 8. 估算

M0 1–1.5（含四轮复核）；M1 探针 2.5–3；M2 功能 2.5–3；M3 1.5–2；M4 0.5–1；合计 **8–10.5 天**，M1 出口校准。

## 9. 待第四轮 codex 判定的剩余点

1. E-lite 的降级（模型固定/无交互审批/冷恢复父通知）已被用户接受；验收是否把“D 的在线模型/审批”明确标为不满足，而不是伪通过。
2. 单窗口回传合同是否可接受；跨窗同一操作明确不支持。
3. 停止语义（不承诺目标 turn）是否与 P0 的“取消本轮”冲突；若冲突，改为“宿主停止”并请用户确认。
4. 创建失败对账/索引 label 方案/M1 矩阵是否足以防止伪通过。
5. P7 提升的 seed/attach 具体 API 是否可行；若不可行，F 的保存降级。
