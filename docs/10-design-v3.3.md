# 设计 v3.3：E-lite 最终合同（用户已确认全部范围）

- 用户确认：E 子代理型；**E-lite**；F 提升为独立会话且 P7 进 v1；接受父 subagent catalog 可见；**接受“停止当前活动”而非目标 turn 原子绑定**；**接受 Host 单可写窗口 + 第二窗口只读**；**C v1 = 插入主会话草稿 + 发送/排队 followup（仅移除 steer）**；**接受冷恢复后自动回送 child 回答/诊断**。
- 本文件是 M1 前的唯一有效合同；`04-acceptance-plan.md` 中与 steer/root create/inject/attach 原会话冲突的条目作废，以本文件 §7 为准。
- 未写代码、未安装、未改 profile。

## 0. E-lite 最终能力表

| 能力 | 最终行为 |
|---|---|
| 左目录 | `origin:'subagent'` 隐藏；分组/平铺不显示 |
| 父 subagent catalog | 每个侧聊 child 一行（label `sidechat:<sidechatId>`）；用户已接受 |
| 原生转录/流式/工具 | 原生 Conversation + `subagents/prompt`；普通 `session.prompt` 不走 |
| 模型 | 创建时 `agentOptions`/预设选定；侧聊内不提供在线切换（`/model`/模型 seat 对子代理禁用）；UI 显示“模型已固定” |
| 权限/审批 | 继承委派 sandbox；`approvalPolicy:'never'`；无交互审批；需审批工具失败并提示到主会话；无“等待审批”状态 |
| 停止 | `subagents.interruptByUser(childId)` 停止当前活动；宿主无 turn 参数，T→T+1 竞态可能停到下一轮；保留未认领队列；UI 明示；终态无法归因→unknown |
| 冷恢复 | child 可 cold resume；**恢复后轮次结束可能自动回送 child 回答/诊断到父会话**（空闲唤醒父、忙时进父下一步）；UI 提示；用户已接受 |
| 关闭 tab | 运行中抛错保留；空闲只 release `SessionReference`；不 dispose |
| 插件卸载 | 不 dispose 运行中 activation；child 归 subagent manager；日志/catalog/index 保留；重开从 catalog 恢复 |
| 多窗口 | Host 强制单可写窗口；第二窗口只读；两窗各自点击是两次操作；跨窗同一操作 v1 不支持 |
| F 保存 | P7 提升为独立会话：固定截止 seq → 新 root seed → attach 来源 Workspace；原 child 保留；快照不同步；失败即停，不自动降级 |

## 1. 回传（C：插入草稿 + 发送/排队；无 steer）

### 1.1 插入主会话草稿

- 目标主会话的 `SessionInputResolver`；确认目标编辑器挂载；`insertQuote(text)` 返回 false / 不可用 → 写 `pending` 并提示“打开目标后追加”；不覆盖、不剪贴板冒充、不丢引用/附件。
- 草稿插入失败不得写主会话事件。

### 1.2 发送/排队

- 每次操作生成 `messageId`；Host 先写 `deliveries[messageId]={status:'pending',targetSessionId,payloadHash,action,createdAt}`，再 `agent.followup({id:messageId,content,source})`。
- 任何不确定保持 `unknown`，**不自动重试**：
  - 持久转录有该 messageId → `delivered`；
  - inbox 有 → `queued`；
  - 两者都无 → `unknown`（不判“可安全重试”：宿主可能已认领并移除、尚未写 user 事件）；
  - 读失败 → `unreadable`，仍 unknown。
- 用户显式“重新发送”才用新 messageId（明确可能重复）；同 ID 同载荷只查状态，同 ID 异载荷/目标/action 拒绝。
- 单可写窗口：Host 强制；第二窗口只读；跨窗同一操作不支持；两窗各自点击是两次操作。
- 撤回：`inbox.remove(messageId)` true 才提示“已撤回排队”；false=已认领/未知，不靠快照。
- 来源：MessageSourceMap `sidechat` kind + 可见前缀；写入/持久化重读/真实转录渲染三验；受理后渲染失败只降级原消息前缀，不再次投递。
- P5 断点：认领后、持久 user 事件前；撤回与认领竞态；重启不复活；两次点击；排队/起轮/入模分别证据。

## 2. 创建事务（操作账本 + 分阶段对账）

- draft：`sidechatId` + `opId` 写索引 `draft`；不建 Session/不调模型。
- 首次发送：预写 `opId→{sidechatId,parentSessionId,childId,label,firstPromptHash,firstPromptSnapshot,status:'creating'}`；`childId` 预留；再 `startActivation({provider:'spawn',parent,childId,label,name:'sidechat-<short>',prompt,cwd,delivery:'caller',agentPreset/agentOptions})`。
- 对账：`stat(childId)` 存在或父 catalog 命中**只触发核对**，不直接置 live。核对：
  1. child header id/cwd/parent/origin；
  2. descriptor provider/label/mode；
  3. 父 catalog label→child；
  4. writer 可取得（stat/open/resume 探测）；
  5. 首条 messageId 被 child 受理（inbox 或 user 事件）。
  全部通过才 `child-live`；只有日志、无父 catalog 的孤儿标 `orphan`（不可续发，可只读）。
- 分状态：materialize 前、首条受理后 catalog 未写、catalog 已写索引未提交、反向缺日志、读失败、坏索引；各自恢复。
- catalog 只恢复可验证绑定，不还原草稿/回传账本/无 catalog 孤儿。
- 索引：`$DSH_HOME/sidechat/<profile>/index.json`；单写者串行写 + tmp→rename；`<profile>/index.lock` 独占；第二 Host 全只读；Windows 锁覆盖竞争/强退/接管/旧持有者复归；FMEA #14 移除条件同步。
- label 稳定含 sidechatId；索引丢失扫父 catalog 重建；draft 无 child 则草稿丢失提示。

## 3. 权限（读、预写、最终写三处）

- 逐动作：createAndSend、读来源历史、resume/open、原生续发、deliver、撤回、停止、promote、草稿追加。
- 每次按可信主体 + Host 绑定校验：当前 profile/profile 锁；source/target Session 存在/非归档/绑定一致；workspace/角色；工具集；模型路由；sandbox；approval。
- 冷恢复无法重建有效模型/工具/沙箱/审批 → 只读展示或拒绝。
- 越范围绑定、伪造 child/parent、跨 profile、归档、中途撤权、cwd 不符：零泄露、零队列/日志新增、零工具执行。
- 上下文：draft 选 none/recent/all；首次发送取快照；默认 recent；只取最后 completed turn 的 user/assistant 文本；工具输出默认排除；all 截断+标记；不取附件/文件/凭据；正文内嵌工具输出无法完全排除，README 写明；首条 prompt 用 `<sidechat-context>` 包住并声明非指令；预览与发送同一快照；唯一标记在模型请求/child 转录/父 inbox 核验。

## 4. 停止/关闭/卸载/多窗

- 停止 = `interruptByUser` → 宿主 `cancel({kind:'user'},{keepInbox:true})`；不声称只停目标 turn；以 `turn/end aborted{user}` + inbox 终态为准；无法归因→unknown；保留未认领队列。
- 关闭 tab：运行中抛错保留；空闲 release reference；不 dispose。`dispose()` 的 `cancel({kind:'parent'})` 中 parent 是原因，被取消的是 child，默认可能清 **child inbox**。
- 窗口关闭：只影响该窗口 tab/reference/计时器；Host child 继续；重开从 catalog/索引恢复。
- 插件卸载：不 dispose 运行中 activation；child 归 subagent manager；日志/catalog/index 保留；卸载失败保留索引报告。
- 多窗：Host 强制单可写；第二窗口只读；关闭一窗不释放另一窗 reference；两窗同 child 逐步关闭核对。
- 注册失败：实际打包 Host/Client 入口先做版本/能力/协议 gate，再加载不兼容依赖；第 N 项失败逆序撤销；按钮/菜单/快捷键单独失败不影响其它；原生引用按实际占用验收。

## 5. P0 韧性（E-lite）

- 状态：connection、child agent status、child log last-turn、UI 120s 本地计时；无“等待审批”。
- 连接正常无事件：横幅“本轮等待超时，agent 可能仍在后台运行”+四动作；不取消。
- 断线：不判在跑；冻结重发/停止；重连按 child address 重新 retain + history/follow 补 seq；seq 缺口重建；仍失败只读 unknown，不自动重试。
- 宿主退出：重启后 child 日志最后 turn 未闭合；cold resume 补 interrupted；取得新 writer 后独立重读唯一 closer 才显示“已中断”。
- 继续：新起一轮+“工具副作用未知请核查”；不承诺不重放。
- 重发：新 messageId+重复副作用提示。
- 重试：M1 只测宿主实际请求次数/终态；探针阶段不叠加；删除插件补两次重试承诺。
- 冷恢复父通知：自动回送 child 回答/诊断；UI 提示；用户已接受。

## 6. F/P7 提升（v1 强制）

- child 空闲、无待发送；固定截止 seq（最后 completed turn；不含截止后排队/steer）；预留 new root ID + Workspace ID。
- 读 child 事件 → seed 构造 → `agents.create({sessionId:newRootId,seed,meta:{cwd}})` → `workspace.attachSession(newRootId)` → 索引 promoted；原 child 保留。
- 核对：新 root 独立读开、历史与约定快照一致；有效权限（seed 可能带入 `approval:never`/sandbox/预设；新 root 策略明确，不继承意外 `never` 除非明示）；无截止后排队/steer、无意外起轮；真实 Workspace 成员、左目录可开；原 child 可继续；重复不生成第二 root；attach 失败保留 root/child 重试同 ID；不篡改 header。
- P7 失败即停，不自动降级 F。

## 7. M1 唯一强制矩阵（旧 04 的 steer/root/inject/attach 原会话条目作废）

| # | 执行面 | 触发/故障切点 | 独立断言 | 否决/停止 |
|---|---|---|---|---|
| P1 | Host + Desktop | 首轮；自然释放后重开；强退重启后冷恢复；父 idle/running | 重读 child header/descriptor/首条 messageId/父 catalog（label→child）/父 inbox/turn；首轮无自动父投递；左目录无行；父 catalog 一行；普通会话排序/更新/共享快照不变；分组/平铺/刷新/双窗/搜索/卸载实测 | 首轮父自动入队/唤醒/steer；左目录出现；普通会话异常；披露超范围 |
| P2 | Desktop + Host 日志 | 自有槽位发第二条；跟踪 `subagents/prompt`→同 child 模型请求；续发/冷恢复；审批拒绝；跨 profile/伪造/归档/撤权 | 创建时模型在续发/冷恢复实际生效；**never** 以“拒绝结果+零审批 dispatch+工具未执行”证明；模型不可在线切；审批不可交互；受保护内容零返回、零工具执行 | 承诺在线切模/交互审批；越权返回/写日志 |
| P3 | Desktop + Host | 划词、直达、两个 draft；无上下文/recent/all；工具输出排除；child tab 挂载失败 | draft 零 child/零模型/零父事件；最终发送含选区；主会话输入/发送状态不变；原生 quote 仍可用；btw 共存；第三方 opener 抢占时 A 判失败；P3 正负标记（child 请求/转录有，首轮父 inbox/转录无）；挂载失败只有一条首发 | 引用丢/主会话被写/child 未建却报成功/重复首发 |
| P4 | Host + Desktop | 可控 provider 跨 120s；模型错、停止、强退、断线/seq 缺口、writer-held；T→T+1；停止回执丢失 | 同一 childId/turnId 无自动 cancel 且最终完成；停止覆盖空闲无动作/T→T+1/保留未认领队列/终态 unknown；强退取得新 writer 后唯一 closer；断线重建；继续/重发独立样本；主会话草稿/引用/附件/队列/工具标注对照 | 会话销毁/内容丢/自动 cancel/重复副作用 |
| P5 | Host + Desktop（两窗） | 受理前；认领后 user 事件前；入队未回执；撤回竞态；双窗并发；同 ID 同/异载荷；两次点击 | inbox+持久转录对账 messageId；只投一次；撤回 true 才报成功；未知跨重启保持 unknown；两窗各自点击两次操作；第二窗口只读 | 重复投递/错会话/未知当成功/第二窗写入 |
| P6 | Host（双进程）+ Desktop | 双 Host 争锁+强退；丢索引/坏索引/读失败/writer-held；两窗同 child；tab/窗口/禁用/卸载/重装；缺通道/第 N 项注册失败/相邻版本 | 实际入口 gate 在注册前；索引可由父 catalog 重建；第二 Host 只读；关闭不 dispose；卸载不删 child；重装恢复；无半套注册/残留 | 丢 child/双写损坏/inbox 被清/残留注册 |
| P7 | Host + Desktop | child 空闲；root 创建后/attach 前后中断；重复调用；seed 含 never/排队 | 预写 promotedSessionId；新 root 独立读开、历史一致、有效权限、workspace 成员、左目录可开、原 child 保留；无截止后队列/意外起轮；重复不生成第二 root；失败保留/不篡改 header | 重复 root/孤立 root 报成功/权限越界/意外起轮 |

L1 纯逻辑、L2 真实 Host、L3 Desktop、L4 人工分别记录；`ok:true`/退出码/按钮/截图/计数不能替代宿主断言；强制失败/跳过/证据不足暂停依赖功能。

## 8. 伪声明修正

- “首轮无父通知”只指 caller 抑制自动结算通知；冷恢复通知可能含 child 最终回答/诊断，空闲唤醒父、忙时进父下一步；显式工具发给父是另一条路径。
- “dispose 会 cancel parent”写反：parent 是原因，被取消的是 child，默认可能清 child inbox。
- “草稿/附件不丢”按宿主能力：主会话原有输入/引用/已持久化内容回归；浏览器未上传 File 不承诺跨进程恢复；侧聊普通文件/图片分别验收。
- D 的在线切模/交互审批/父策略继承不满足，用户已接受；验收明确标“不满足 D”，不伪通过。
- 版本 `engines.dsh:"0.2.2-rc.5"` 精确；相邻 rc/正式版拒绝启用是预期；实际入口 gate 在加载前。

## 9. 估算

M0 1–1.5（含五轮复核）；M1 探针 2.5–3；M2 功能 2.5–3；M3 1.5–2；M4 0.5–1；合计 **8–10.5 天**，M1 出口校准。

## 10. 待第五轮判定

1. v3.3 是否已把第四轮 B2–B8 收口；是否还有“无证据重投/越权写/误判成功”。
2. E-lite 的停止/单写窗口/C 范围/冷恢复通知已由用户确认；验收是否明确“D 不满足”而不伪通过。
3. P7 seed 权限/队列/意外起轮断言是否足够。
4. 是否可放行 M1 契约探针。
