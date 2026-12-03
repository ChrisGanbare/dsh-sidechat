# 设计 v3.4：写入边界、恢复表、逐样本否决（第五轮复核后）

- 用户已确认全部范围（E-lite、停止当前活动、单写窗口、C 插入草稿+排队、冷恢复自动回送回答/诊断、P7 进 v1）。本文件只修合同与探针判据，不重开产品范围。
- 本文件覆盖 10 的相应段落；`04-acceptance-plan.md` 的 steer/root create/inject/attach 原会话/在线切模/交互审批/取消本轮旧条款作废，以本文件 §7 为准。
- 未写代码、未安装、未改 profile。

## 0. 三条硬规则

1. **只有宿主写入事实能报成功**：`accepted`=宿主受理回执；`queued`=inbox 事件；`claimed`=`user/message` 事件；`delivered`=持久转录。UI 不得用前两者报后两者。
2. **任何不确定保持 `unknown`**；不自动重试；用户显式重发用新 ID。
3. **检查与写入在同一 Host 串行临界区**；授权在读、预写、最终写三处校验，消除 check-then-write 间隙。

## 1. 操作身份与写入边界

- `opId`：一次用户手势（打开/发送/回传/停止/提升）。
- `sidechatId`：draft/侧聊稳定身份。
- `childId`：创建/冷恢复的 child 身份（Host 预留）。
- `messageId`：回传消息稳定身份。
- `promotedSessionId`：P7 新 root 身份。
- `firstPromptHash = SHA-256(canonical{action:'create', parentSessionId, sidechatId, childId, label, contextMode, contextSnapshot, selection, question})`；索引只存 hash，不存正文。
- `payloadHash`（回传）= SHA-256(canonical{action:'deliver', sidechatId, targetSessionId, mode:'followup', contentBlocks(normalized), sourceSidechatFields})；同 ID 同 hash 返回原状态；同 ID 异 hash 拒绝。
- 回传临界区：Host 校验授权 → 查 ledger（messageId）→ 写 pending → 调 `agent.followup` → 写 accepted/queued/claimed；同一临界区串行，避免检查后撤权/目标切换。
- 创建临界区：Host 校验授权/父 live/锁 → 预写 `opId→{sidechatId,childId,label,firstPromptHash,status:'creating'}` → `startActivation` → 记录返回 messageId → 对账 → 状态升级。失败不假设无副作用。
- 成功状态升级只能由对应证据触发；任何阶段缺失 → `unknown`，不升级。

## 2. P5 回传逐样本（拆开，不合并通过）

| 样本 | 触发/切点 | 独立断言 | 否决 |
|---|---|---|---|
| S5.1 第二窗口只读 | 窗口 B 点回传/草稿 | Host 拒绝、零 ledger 写入、零 inbox/转录新增、UI 明示只读 | 第二窗口产生任何写入/投递 |
| S5.2 同 ID 重放 | 同一 messageId 同载荷重复请求 | 返回原状态；零新增 ledger/inbox/转录 | 新增第二条消息 |
| S5.3 同 ID 异载荷 | 改 content/target/mode | 拒绝；零写入 | 覆盖/新建 |
| S5.4 两次明确点击 | 两个 messageId | 两条消息，顺序/归属正确；用户意图 | 被误判重复而丢一条 |
| S5.5 认领后 user 事件前断点 | Host 在 claim 与 user/message 之间 kill | 重启后双查无 → `unknown`；同 ID 重查零新增；显式新 ID 才可重发 | 判为 not-delivered 自动重投/复活 |
| S5.6 撤回竞态 | remove 与 claim 同时 | remove true 才报“已撤回排队”；false → 已认领/未知；成功撤回后该 ID 不被消费 | 撤回失败却报成功/撤回后复活 |
| S5.7 草稿追加 | 目标已有文字/引用/附件；目标未挂载；pending 后打开 | 只改目标；原草稿/引用/附件保留；不自动发送；pending 后显式追加一次；失败提示 | 改错会话/覆盖/自动发送/重复追加 |

- 排队/起轮/入模分别用 inbox 事件、turn/start、真实模型请求取证；不以 UI 文案代替。
- 来源标记三验；受理后渲染失败只降级原消息前缀，不再次投递。
- Host 单可写窗口：窗口 B 的所有写入口拒绝；两窗各自点击的“两次操作”仅在可写窗口内成立。

## 3. P4 停止逐样本

| 样本 | 触发 | 独立断言 | 否决 |
|---|---|---|---|
| S4.1 空闲/不存在 | child idle 或已释放时停止 | 宿主可能 accepted；UI 显示“无当前活动”；零 turn 变化/零队列变化 | 报“已取消当前轮” |
| S4.2 T→T+1 | T 结束瞬间停止 | 记录停止时活动 turn、持久终态、保留队列 ID；若停到 T+1，UI 标“下一轮被停止/unknown”；不丢队列 | 声称只停 T/丢队列 |
| S4.3 停止回执丢失 | 停止后无终态 | unknown；不自动重试；用户可显式再停 | 报成功 |
| S4.4 停止并关闭 | 运行中点组合动作 | 释放 reference 前重读 child 当前状态；有新活动/unknown 保留 tab；不 dispose | 关掉后轮次被清/队列丢 |
| S4.5 强退 | kill Host 后重启 | 取得新 writer 后独立重读唯一 closer；旧 writer 未释放不判 interrupted；断线/seq 缺口重建有证据 | 重复 closer/丢内容 |

- 停止一律 `interruptByUser`（keepInbox）；不 dispose；`dispose` 的 `cancel({kind:'parent'})` 中 parent 是原因，取消的是 child，可能清 child inbox。

## 4. P1/P6 创建与恢复逐例

预写：`opId,sidechatId,childId,label sidechat:<sidechatId>,firstPromptHash,parentSessionId,status:creating`。`firstPromptHash` 是首条的唯一可持久身份；`startActivation` 返回的 messageId 后补记。`stat`/父 catalog 命中只触发核对，不直接升级。

| 切点 | 恢复动作 | 允许报告 | 否决 |
|---|---|---|---|
| materialize 前 | 无 child；可重试同 childId | `draft`/`create-failed` | 报已创建 |
| child 已建、首条未受理 | 核对 header/descriptor；无受理证据不续发 | `orphan`/`creating` | 报 live/续发 |
| 首条已受理、catalog 未写 | 用 child 事件 + firstPromptHash 对账；补 catalog 前只读 | `creating`/`orphan` | 报 live |
| catalog 已写、索引未提交 | 父 catalog label→child 对账补索引 | `child-cold` | 报丢失/新建 |
| 反向缺日志 | 索引/catalog 有、日志无 → `lost` | 只读/诊断 | 删除/重建同名 |
| 读失败 | `unreadable`，不等于不存在 | 只读/重试读 | 判 lost/新建 |
| 坏索引 | 隔离 corrupt；父 catalog 重建；无备份只读修复 | `corrupt`/重建 | 空索引继续写 |

- 冷续发必须实际重验父 catalog；只有日志的孤儿不得续发。
- writer 证据：`sessionPersistence.open(id,'write')` 或 resume 探测；仅 `stat` 不算 writer。
- P6 双 Host：竞争 Host 拒写；强退后新 Host 实际取得写权；旧持有者迟到写入被拒；索引锁 + Host 单写窗口双保险。
- FMEA #14 移除条件：用户明确确认 + child 日志不可读/不存在 + 无 pending delivery/无 catalog 引用；否则只隐藏不删。

## 5. P2/P3 授权与桌面链路

### 5.1 逐动作拒绝用例

| 动作 | 拒绝条件 | 零副作用断言 |
|---|---|---|
| createAndSend | 父非 live/跨 profile/伪造 childId/label 已占用/锁不可用/父权限无法捕获 | 无 child/无 catalog/无模型请求 |
| 读历史 | 非绑定 parent/跨 profile/child 地址不匹配 | 不返回内容 |
| resume/open | 地址与 catalog 不符/日志读失败/旧 writer 未释放 | 只读/拒绝，不新建 |
| 原生续发 | 撤权/归档/cwd 不符 | 无队列/无模型请求 |
| deliver/撤回/停止 | 目标非绑定/撤权/归档 | 无写入/无 turn 变化 |
| promote | child 非空闲/Workspace 无权限/cwd 不符 | 无 root/无 attach |

- 撤权注入在“入口校验通过、实际副作用前”的间隙；最终写临界区重验并拒绝。
- 冷恢复自动父通知也按当前授权路由；父归档/离线不唤醒，UI 提示。

### 5.2 P2 同一 child 桌面链路

- `sessions.retain(address)` → 自有槽位挂载原生 Conversation → 从 Composer 发第二条 → 跟踪 `subagents/prompt` → 同一 child 模型请求 → 轮次结束前增量流 → 工具结果桌面渲染 + 持久事件。
- 创建时选定模型在续发/冷恢复后实际生效；`never` 以“拒绝结果 + 零审批 dispatch + 工具未执行”三联证明；审批测试必须到达需要审批的工具决策点。
- 模型不可在线切、审批不可交互；UI 明示。
- 跨 profile/伪造/归档/撤权：受保护内容零返回、零工具执行。

### 5.3 P3 划词/草稿/首条

- 划词最终发送含选区；主会话输入/发送状态不变；原生 quote 仍可用；btw 共存；第三方 opener 抢占时 A 判失败；child tab 挂载失败只有一条首发。
- 正负标记：child 请求/转录有；首轮父 inbox/转录无。
- 草稿 S5.7 同验。

## 6. P7 提升（v1 强制）

- 副作用前持久绑定：`opId,childId,cutSeq,newRootId,workspaceId,status:'promoting'`。
- 固定 cutSeq（最后一个 completed turn；不含截止后排队/steer）；seed 构造；`agents.create({sessionId:newRootId,seed,meta:{cwd}})`；`workspace.attachSession(newRootId)`；索引 promoted。
- 切点：
  - root 创建结果不明：按 newRootId 查日志/header；存在则核对，不存在可重试同 ID；不得新建第二个。
  - attach 结果不明：查真实 Workspace `sessionIds`；在则 promoted；不在则保留 root/child，重试同 ID。
  - 索引未提交/回执丢失：promoted 仅在独立读回 root + 快照 + workspace 成员后报告。
- 断言：新 root 身份/历史一致；有效权限（seed 可能带入 approval:never/sandbox/预设；新 root 策略明确，不继承意外 never 除非明示）；无截止后队列/steer、无意外起轮；workspace 成员；左目录可开；原 child 实际可续发；重复不生成第二 root；不篡改 header。
- P7 失败即停，不降级 F。

## 7. M1 唯一矩阵（替换 04 旧条款）

| # | 执行面 | 样本（含切点） | 独立证据 | 否决/停止 |
|---|---|---|---|---|
| P1 | Host+Desktop | 首轮；自然释放后重开；强退冷恢复；父 idle/running；冷恢复父通知 | child header/descriptor/首条 messageId/firstPromptHash/父 catalog/父 inbox/turn；首轮无自动父投递；冷恢复通知来源/回答或诊断内容/实际落点/UI；左目录无行；父 catalog 一行；普通会话排序/更新/共享快照；分组/平铺/刷新/双窗/搜索/卸载 | 首轮父自动入队/唤醒/steer；左目录出现；普通会话异常；披露超范围 |
| P2 | Desktop+Host | 同一 child retain→槽位→原生 Conversation→第二条→subagents/prompt→模型请求→增量流→工具结果；创建模型续发/冷恢复；never 审批决策点；跨 profile/伪造/归档/撤权 | 真实请求/增量流/工具持久事件；模型固定；never 三联（拒绝/零 dispatch/工具未执行）；受保护内容零返回/零工具执行 | 在线切模/交互审批承诺；越权返回/写日志 |
| P3 | Desktop+Host | 划词/直达/两个 draft；无上下文/recent/all；工具输出排除；child tab 挂载失败；S5.7 草稿 | draft 零 child/零模型/零父事件；最终发送含选区；主会话输入/发送不变；原生 quote/btw；第三方 opener A 失败；正负标记；挂载失败一条首发；草稿只改目标/保留原内容/不自动发送/追加一次 | 引用丢/主会话被写/child 未建报成功/重复首发/改错会话 |
| P4 | Host+Desktop | S4.1–S4.5；可控 provider 跨 120s；模型错；强退；断线 seq 缺口；writer-held | 同一 childId/turnId 无自动 cancel 且完成；停止样本按 §3；唯一 closer；断线重建；继续/重发独立样本；主会话草稿/引用/附件/队列/工具标注对照；D1 六条逐项映射 | 会话销毁/内容丢/自动 cancel/重复副作用/报错成功 |
| P5 | Host+Desktop 两窗 | S5.1–S5.7；受理前/认领后 user 事件前/入队未回执/撤回竞态/双窗并发/同 ID 同异载荷/两次点击 | §2 表；inbox+持久转录；第二窗零写入；unknown 跨重启；显式新 ID 才重发；来源三验 | 重复投递/错会话/未知当成功/第二窗写入 |
| P6 | Host 双进程+Desktop | 双 Host 争锁+强退；丢/坏/读失败/writer-held；两窗同 child；tab/窗口/禁用/卸载/重装；缺通道/第 N 项注册失败/相邻版本；实际打包入口 gate | 竞争拒写；新 Host 取得写权；旧持有者迟到写入拒；索引可由父 catalog 重建；第二 Host 只读；关闭不 dispose；卸载不删 child；重装恢复；入口 gate 早于加载；无半套注册/残留 | 丢 child/双写/inbox 被清/残留注册/不兼容依赖被求值 |
| P7 | Host+Desktop | root 创建后/attach 前后中断；重复调用；seed 含 never/排队 | §6；预绑定 op/child/cut/root/workspace；独立读回身份/快照/权限/成员；无遗留队列/意外起轮；原 child 续发；重复不生成第二 root | 重复 root/孤立 root 报成功/权限越界/意外起轮/未挂载报成功 |

L1 纯逻辑/L2 真实 Host/L3 Desktop/L4 人工分别记录；`ok:true`/退出码/按钮/截图/计数不能替代宿主断言；强制失败/跳过/未命中切点/证据不足暂停依赖功能；预期 unknown 仅在确证命中歧义窗口且无重投/复活/额外副作用时通过。

## 8. 伪声明修正

- “需审批工具失败并提示到主会话” → “侧聊显示拒绝，并提示用户可到主会话执行；不自动父投递”。
- 第二窗口只读：窗口 B 的点击由 Host 拒绝并零写入；两窗各自点击的两次操作仅在可写窗口内成立。
- `accepted` 只证明受理；`queued` 只证明队列；root 创建成功只证明 P7 一个阶段。不得用局部成功报整体成功。
- dispose 的 parent 是原因，被取消的是 child，可能清 child inbox；不能当视图释放。
- 草稿/附件按宿主能力；浏览器未上传 File 不承诺跨进程恢复。
- D 在线切模/交互审批/父策略继承不满足，用户已接受；验收明确标“不满足 D”。

## 9. 旧验收作废清单

`04-acceptance-plan.md` 中以下条目作废/替代：
- C 的“引导当前轮/steer” → 仅插入草稿 + followup 排队（本文件 §2）。
- root create / 未挂 Workspace 隐藏 / 客户端 list 过滤 → E 子代理型（10 §0）。
- `agent.inject` 首条上下文 → 首条 prompt 直接包含（10 §3）。
- attach 原侧聊到 Workspace → P7 提升为独立 root（本文件 §6）。
- 在线切模/交互审批/取消本轮目标 turn → E-lite（10 §0；本文件 §3/§5）。
- 旧 FMEA #14“提供移除记录” → 本文件 §4 移除条件。

## 10. 必须停

任一样本失败/跳过/未命中切点/只有加载回执截图/证据不足 → 停在该门禁；P7 失败即停不降级；第二 Host 能写/重复投递/越权写入/关闭清队列/首轮自动父投递/披露超范围/不兼容依赖被求值 → 立即停并回用户。
