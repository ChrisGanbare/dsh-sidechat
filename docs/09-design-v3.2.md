# 设计 v3.2：E-lite 收口（第四轮复核后）

- 第四轮结论：E-lite 可以诚实交付；但回传重投、创建/提升的部分提交、写入授权、探针误判仍阻塞 M1。
- 本文件只列 v3.2 的收口改动 + 需用户确认的 4 项；未写代码、未安装、未改 profile。

## 1. 回传：取消“自动重试”，只保留结果未知

- 每次用户明确操作生成 `messageId`；Host 先写 `deliveries[messageId]={status:'pending',targetSessionId,payloadHash,action,createdAt}`，再 `agent.followup({id:messageId,...})`。
- **任何不确定都保持 `unknown`，不自动重试**：
  - 转录有该 messageId → `delivered`；
  - inbox 有 → `queued`；
  - 两者都无 → `unknown`（不判“可安全重试”，因为宿主可能已认领并移除、尚未写 user 事件）；
  - 读失败 → `unreadable`，仍是 unknown。
- 用户显式“重新发送”才生成**新 messageId**（明确可能重复）；同 messageId 同载荷只查原操作返回状态，同 ID 异载荷/目标/action 拒绝。
- 单窗口合同：Host 强制单可写窗口（见 §4）；第二窗口只读；两窗各自点击是两次操作，允许两次；跨窗同一操作不支持，README 写明。
- P5 断点：认领后、持久 user 事件前；撤回与认领竞态；重启后不复活；两次独立点击；排队/起轮/实际入模分别证据。
- 草稿插入：目标 `SessionInputResolver`；`insertQuote` false/未挂载 → pending + “打开目标后追加”；不覆盖、不剪贴板冒充、不丢引用/附件。此项属于 C 的“插入草稿”，不是第三形态。

## 2. 创建：操作账本 + 分阶段对账

- draft 打开：`sidechatId` + `opId` 写索引 `draft`；不建 Session/不调模型。
- 首次发送：预写 `opId→{sidechatId,parentSessionId,childId,label,firstPromptHash,firstPromptSnapshot,status:'creating'}`；`childId` 预留；再 `startActivation`。
- 失败/重启对账时，`stat(childId)` 存在或父 catalog 命中 **只触发核对**，不直接置 `child-live`：
  1. child header 的 id/cwd/parent/origin；
  2. descriptor（provider/label/mode）；
  3. 父 catalog 的 label→child 映射；
  4. writer 是否可取得（`sessionPersistence.stat`/open 或 resume 探测）；
  5. 首条 messageId 是否被 child 接受（inbox 或 user 事件）。
  全部核对通过才 `child-live`；只有日志、无父 catalog 的孤儿标 `orphan`（不可直接续发；可只读查看）。
- 分状态：materialize 前、首条受理后 catalog 未写、catalog 已写索引未提交、反向缺日志、读失败、坏索引；各自恢复动作。
- catalog 只能恢复可验证绑定；不能还原草稿、回传账本或无 catalog 孤儿。
- Windows 双 Host：实际拒写、强退后接管、旧持有者复归；第二 Host 所有写入口只读；FMEA #14 移除条件同步。
- 单可写窗口：Host 强制（锁/所有者标识），不是仅索引锁；第二窗口只读并提示。

## 3. 停止与关闭（需用户确认语义）

- 统一命名 **“停止侧聊当前活动”**，不再写“取消本轮 T”：
  - `subagents.interruptByUser(childId)` 在宿主执行时停止当前活动；空闲/不存在也可能返回 accepted；
  - 不承诺只停目标 turn；T→T+1 竞态时可能停到 T+1；
  - 以 `turn/end aborted{user}` + inbox 终态为准；无法归因时 `unknown`；
  - 保留未认领队列（宿主 keepInbox）。
- 关闭 tab：运行中抛错保留；空闲只 release reference；**不 dispose**。`dispose()` 的 `cancel({kind:'parent'})` 里 parent 是**原因**，被取消的是 child，默认可能清 **child inbox**；不能当视图释放。
- 插件卸载：不 dispose 运行中 activation；child 归 subagent manager；child 日志/catalog/index 保留；重开从 catalog 恢复；卸载失败保留索引并报告。
- 强退恢复：取得新 writer 后独立重读**唯一持久 closer**；断线/seq 缺口重建单独验证。

## 4. 权限：读、预写、最终写三处校验

- 每个动作（createAndSend/读历史/resume/原生续发/deliver/撤回/停止/promote/草稿追加）按可信主体 + Host 绑定校验：
  - 当前 profile/profile 锁；source/target Session 存在/非归档/与绑定一致；
  - 当前权限：workspace/角色、工具集、模型路由、sandbox、approval；
  - 冷恢复无法重建有效模型/工具/沙箱/审批 → 只读展示或拒绝。
- 覆盖越范围绑定、伪造 child/parent、跨 profile、归档、中途撤权、cwd 不符：零泄露、零队列/日志新增、零工具执行。
- 上下文：预览与发送同一快照；结构化工具结果排除范围、正文内嵌边界、来源格式受理前可选；受理后只能用原消息可见前缀降级，不再次投递。

## 5. F/P7：提升为独立会话（v1 强制，失败即停，不自动降级）

- 固定快照截止 seq（最后一个 completed turn；不包含截止后排队/steer）、预留 new root ID、目标 Workspace ID。
- 读 child 事件→`buildForkSeed`（或等价 seed 构造）→`agents.create({sessionId:newRootId, seed, meta:{cwd}})`→`workspace.attachSession(newRootId)`→索引 promoted。
- 核对：
  - 新 root 身份/历史与约定快照一致；
  - 有效权限（seed 里可能带入 `approval/policy:never`、sandbox、权限预设；新 root 应有明确策略，不继承意外 `never` 除非明示）；
  - 无截止后排队/steer 遗留、无意外起轮；
  - 真实 Workspace 成员、左目录可打开；
  - 原 child 可继续；
  - 重复调用不产生第二个 root；root 已存在则核对后复用；attach 失败保留 root/child，重试同 ID；不篡改 header。
- P7 失败 → 停，不自动把 F 降级为 P1（用户已确认 P7 进 v1）。

## 6. M1 矩阵增补

- P1：首轮、自然释放后重开、强退后冷恢复；父 idle/running；分别记录宿主通知来源/路由/内容/UI 提示；首轮无自动父投递；左目录无行；父 catalog 一行；普通会话排序/更新/共享快照不变；分组/平铺/刷新/双窗/搜索/卸载。
- P2：实际自有槽位发第二条；跟踪 `subagents/prompt`→同一 child 的真实模型请求/增量流/工具结果；创建时选定模型在续发/冷恢复后实际生效；**never** 以“拒绝结果 + 零审批 dispatch + 工具未执行”证明；跨 profile/伪造/归档/撤权零副作用。
- P3：划词最终发送含选区；主会话输入/发送状态不变；原生 quote 仍可用；btw 共存；第三方 opener 抢占时 A 判失败；child tab 挂载失败只有一条首发；P3 标记正负断言（child 请求/转录有，首轮父 inbox/转录无）。
- P4：慢轮正常完成、模型错误、停止、强退拆成独立样本，逐项映射 D1 六条 P0；停止覆盖空闲无动作、T→T+1、保留未认领队列、终态无法归因 unknown；强退取得新 writer 后唯一 closer；断线/seq 缺口重建。
- P5：认领后持久 user 事件前断点；同 ID 同/异载荷；两次点击；撤回竞态；重启不复活；排队/起轮/入模分别证据。
- P6：实际打包 Host/Client 入口先做版本/能力/协议 gate，再加载不兼容依赖；必需注册 vs 可选入口失败边界；第 N 项失败逆序撤销无残留；tab/窗口/禁用/卸载/重装/Host 退出分别核对引用、计时器、child 激活、writer、队列、日志；同步 close handler 只对实测路径。
- P7：见 §5。

## 7. 伪声明修正

- “首轮无父通知”只指 caller 抑制自动结算通知；冷恢复通知可能包含 child 最终回答/诊断，空闲唤醒父、忙时进父下一步。P1 验内容/去向；显式工具发给父是另一条路径。
- “dispose 会 cancel parent”写反：`parent` 是原因，被取消的是 child；默认可能清 child inbox。
- “草稿/附件不丢”按宿主能力：主会话原有输入/引用/已持久化内容回归；浏览器未上传 File 不承诺跨进程恢复；侧聊普通文件/图片分别验收。
- D 的在线切模/交互审批/父策略继承不满足，用户已接受；验收明确标“不满足 D”，不伪通过。

## 8. 需用户确认的 4 项

1. **停止语义**：接受“停止侧聊当前活动，轮次切换时可能停到下一轮”，还是要求宿主原子绑定目标 turn（若要求，E-lite 需等宿主能力/另设计）？
2. **单可写窗口**：接受 Host 强制单可写窗口 + 第二窗口只读（新限制），还是要求多窗口同时写？
3. **C v1 范围**：保留“插入主会话草稿 + 发送/排队 followup”（仅移除 steer），还是只做 followup（移除插入草稿）？
4. **冷恢复通知内容**：接受冷恢复后的轮次可能把 child 最终回答/诊断自动回送父会话（空闲唤醒/忙时进下一步），还是只接受状态提醒（需自定义 host 路径）？
