# 设计 v3.7：可执行 M1 判定矩阵（第八轮后）

- 只修第八轮 5 项 + 给出可直接执行的 P1–P7 表格；v3.6 其余合同继续。
- 用户范围不变；未写代码/未安装/未改 profile。

## 0. 状态机与缺证规则（替代“查无”推断）

- 每个操作有 `opId` + 持久 phase：`dispatched`（调用前写）/ `observed`（正向证据）/ `unknown`（缺证或超时）/ `failed`（独立终止证据）。
- **缺证 = `unknown`**：日志无 marker、root 无日志、Workspace 无成员、无回执，均不得判 `failed` 或 `not-delivered`。
- 只有正向证据或独立终止证据（Host 明确未受理/已终止且不会再生效；原操作键原参数幂等只授予**安全重放资格**，不等于终止证据）才能推进。
- 安全重放：仅当 phase=dispatched 且 Host 幂等保证，或独立终止证据同时排除既成副作用/迟到提交；否则 `unknown`。
- 新 ID 仅用于**明确的新意图**（用户知悉可能重复后显式重发/新侧聊/新回传）；P7 重复调用不生成第二 root。

## 1. P7 阶段状态机

- 持久阶段：`create-dispatched`（原参数+opKey 预写）→ `create-observed`（独立读回 newRoot 日志/header）→ `attach-dispatched`（原参数+opKey 预写）→ `attach-observed`（真实 Workspace `sessionIds`）→ `verify` → `promoted`。
- create 与 attach 各自独立 opKey/参数；不得用成员读回推断 create，也不得用 root 日志推断 attach。
- attach 补写许可：仅当 `attach-dispatched` 且 Host 幂等，或独立终止证据排除既成副作用/迟到提交；否则 `attach-pending/unknown`。
- 终验边界：
  - 独立读回 newRoot header/log；
  - cutSeq 快照一致；区分 seed 带入历史与新产生活动；
  - 新 root 在终验 cut 上**实际队列为空**（nextTurn/nextStep），且 cut 后无 user/message/queue/steer/turn/start；
  - 有效权限显式（seed 可能带入 `approval:never`/sandbox/预设；不意外继承 never）；
  - Workspace 成员；原 child 可续发；索引提交。
- 事件缺口未补 → `pending/unknown`；不报 promoted；P7 失败即停不降级。

## 2. 首条身份：从实际持久事件重算

- 首条 prompt 嵌入 `firstPromptMarker`；预写 `opId,sidechatId,childId,parentSessionId,marker,hash,status:dispatched`。
- 正向对账：读 child 第一个 `user/message` 事件，取**实际 content 文本**，按 §3 的 canonical 规则重算 hash；同时绑定 `opId/childId/sidechatId/parentSessionId` 与事件 seq。
- 匹配 → `first-observed`；marker 缺失 → `unknown`（Host 可能已受理但事件未持久化）；hash/绑定不匹配 → `corrupt/unknown`；日志不可读 → `unreadable`。
- `startActivation` 返回 messageId 作为补充；索引未回填时用实际事件+marker 对账。
- `child-cold` 只在 `first-observed` + header/descriptor/catalog 全匹配后；索引损坏且无法恢复 marker/hash 时，catalog/零散 messageId 不足以升级；未决记录隔离。

## 3. payloadHash：唯一前缀插入点 + 固定字节

- 生成顺序：
  1. 从可信绑定取 `source`；若用 `kind:'sidechat'`，source 字段 `{kind,sidechatId,parentSessionId,childId,action:'deliver'}`；若降级 `kind:'user'`，必须生成可见前缀 `> 来自侧聊《标题》\n`，并把 `sidechatId/parent/child` 写入 ledger 绑定；无可信绑定 → 受理前拒绝。
  2. content = `[text(prefix)]`（仅降级时）+ 用户文本块（按实际顺序）；**前缀只插入一次**；CRLF→LF；不 trim。
  3. 附件：E-lite C 不支持，检测到附件 → 受理前拒绝并提示。
  4. canonical bytes：JSON 对象 `{action,sidechatId,targetSessionId,mode,content,source}`，key 排序、紧凑分隔符（`:`/`,` 无空格）、UTF-8；SHA-256。
  5. Host 受理前用同一实际信封重算；不一致拒绝；同 ID 同 hash 返回原状态零新增；同 ID 异 hash/target/mode 拒绝。
- 固定向量（必须进单测）：
  - V1 `["a\r\nb"]` 与 `["a\nb"]` 同 hash；V2 正文多一个空格 → 不同；V3 前缀变化 → 不同；V4 伪造 source → 拒绝；V5 附件 → 拒绝；V6 降级 user 的 prefix+content 绑定 → 同 hash 仅当内容一致。
- 双窗：B 允许发起尝试；Host 只读拒绝、零业务写入、零 inbox/转录新增；两次独立成功发送只在可写窗口；S5.1–S5.9 保留。

## 4. 授权/来源/正向路由样本（关联 ID）

- 草稿：拒绝 pending 写入/读取/追加 → 零暂存/零读取/零追加/零发送；真实编辑器打开/重挂载零追加；失败暂存仅显式追加一次。
- 冷恢复通知：在 Host 实际父侧分发点注入撤权/写权交接；旧回调必须**先检查 generation/token**；迟到回调零唤醒/零入队；running 父零 `steer`/零下一步注入；父归档/离线/撤权不唤醒。
- P1 关联 ID：child terminal event id ↔ notice/message id ↔ parent inbox/step event id ↔ UI notice id；idle 唤醒、running 下一步分别断言；与首轮 caller/显式回传/C 草稿分开。
- P2：暖续发/冷续发分别指定期望 model id；同一 tool decision id 核对 never 三联（拒绝结果/零审批 dispatch/工具未执行）；审批测试到工具决策点。
- P1–P3 结构化工具结果/正文内嵌/来源兼容：给出输入样本、预期注入文本/排除项、拒绝结果；来源格式受理前决定，hash 绑定实际信封。

## 5. 关闭竞态：原子判定

- close gate：设置 `closing` token 与 child 活动/版本检查在**同一串行临界区**；释放 reference 前校验 token 仍当前；新活动/版本变化/unknown → 保留 tab，不释放。
- 两种顺序注入：新活动先提交 → 关闭失败保留；关闭先提交 → 新活动被拒/不启动。核对 release 次数、tab 去留、原队列 ID。
- P4 映射表：
  | 样本 | D1 条目 | 断言 |
  |---|---|---|
  | 慢轮完成 | #1/#3 | 120s 横幅、无 cancel、完成、转录 |
  | 模型错误 | #2/#4 | turn/end error、可重试、四类区分 |
  | 停止 | #2/#3 | 终态/队列/unknown |
  | 强退 | #4/#5 | 唯一 closer、继续/重发、历史单调 |
  | 断线重建 | #1/#2 | seq 缺口重建/失败 unknown |
- P6 资源表：
  | 路径 | 释放 | 保留 | 断言 |
  |---|---|---|---|
  | tab 关闭 | 该 tab reference/计时器 | child 队列/writer/日志 | 另一 tab 可继续 |
  | 窗口关闭 | 该窗引用 | 另一窗引用/child 队列 | 另一窗仍可用 |
  | 禁用 | 不 dispose | child/log/index | 重开恢复 |
  | 卸载 | 不 dispose | child/log/index | 重装恢复 |
  | 重装 | — | 原 child | catalog/索引恢复 |
  | Host 退出 | — | 日志 | cold resume/唯一 closer |
  | 第 N 项注册失败 | 逆序清理已注册 | 可选入口隔离 | 无残留 |
- 实际打包 Host/Client 入口 gate 早于加载；不兼容依赖求值次数=0。

## 6. P1–P7 可执行矩阵（每行：输入/切点/证据关联/预期/否决）

| # | 输入 | 故障切点 | 证据关联 | 预期 | 否决 |
|---|---|---|---|---|---|
| P1 | 首轮/自然释放重开/强退冷恢复；父 idle/running | child 结束/通知分发 | child terminal ID→notice ID→parent event ID→UI ID | 首轮无自动父投递；冷恢复通知内容/落点符合；左目录无行；父 catalog 一行 | 首轮父自动入队/唤醒/steer；左目录出现；披露超范围 |
| P2 | 同一 child retain→槽位→原生 Conversation→第二条→subagents/prompt | 模型请求/工具决策 | same child/model request/tool decision ID | 增量流；工具持久事件；创建模型续发/冷恢复；never 三联 | 在线切模/交互审批；越权/写日志 |
| P3 | 划词/直达/两 draft/无上下文/recent/all/工具输出排除 | draft→child 交接/挂载失败 | marker/hash/child request/parent log | 最终发送含选区；主会话不变；原生 quote/btw；正负标记；一首发 | 引用丢/主会话被写/重复首发 |
| P4 | 慢轮/模型错/停止/强退/断线/seq 缺口/writer-held | 120s/停止/claim 前 | child turn/terminal/queue ID | 无自动 cancel；停止终态/队列；唯一 closer；D1 六条 | 会话销毁/内容丢/自动 cancel |
| P5 | S5.1–S5.9 | claim 后 user 事件前/撤回竞态/双窗 | messageId→inbox/transcript/parent queue | 只投一次；未知保持；第二窗零写入；草稿正确 | 重投/错会话/未知当成功 |
| P6 | 双 Host 争锁/强退/丢坏索引/两窗/生命周期/入口 gate | 写权交接/注册失败/卸载 | lock owner/writer/catalog/index/release count | 竞争拒写；新 Host 取权；旧回调拒；资源表 | 双写/丢 child/inbox 被清/残留/依赖被求值 |
| P7 | child 空闲/cut/attach 中断/重复 | create/attach 阶段 | create/attach opKey/root ID/workspace member/event cut | 阶段不混；终验全过；无第二 root | 阶段成功报 promoted/重复 root/权限越界 |

## 7. 第九轮判定

1. P7 阶段状态机/终验是否闭环。
2. 首条实际事件重算/绑定是否闭环。
3. payload 唯一前缀/固定字节/向量是否闭环。
4. 授权/通知/P2 关联 ID 是否闭环。
5. 关闭原子判定/P4/P6 资源表是否闭环。
6. 是否可放行 M1。
