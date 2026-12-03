# 设计 v3.6：缺证不得判否、P7 终验、payload 信封、关闭竞态

- 只修第七轮 5 项；v3.5 其余合同继续有效。
- 用户范围不变（E-lite、停止当前活动、单写窗口、C 插入草稿+排队、冷恢复自动回送、P7 进 v1）。
- 未写代码、未安装、未改 profile。

## 0. 总规则：缺证 ≠ 未受理

- `查无`、`日志可读但无 marker`、`root 日志无`、`Workspace 成员无` **都不能证明未受理/未生效**；它们只能触发继续观察，状态保持 `unknown`/`pending`。
- 只有**正向 Host 证据**（child 首条 user 事件含 marker、返回 messageId、inbox 条目、持久 user/message、root 日志+header、真实 Workspace 成员）或**独立终止证据**（Host 明确返回未受理/已终止且不会再生效，或原操作键幂等保证）才能升级状态。
- 任何 `unknown` 不自动重试；用户显式动作使用新 ID，或仅在上述独立证据下复用原 ID。

## 1. 首条：marker 只是正向证据，不是“无 marker 即未受理”

- prompt 嵌入 `firstPromptMarker`；预写 `opId→{sidechatId,childId,marker,hash,status:creating}`。
- 对账：
  - child 第一个 user/message 含 marker + hash 匹配 + child header/descriptor/catalog 匹配 → 首条已受理；
  - 含 marker 但 hash/身份不匹配 → `corrupt/unknown`，不升级；
  - 无 marker、日志可读 → **`unknown`/`creating`**，不能判未受理（Host 可能已受理、首条事件尚未持久化）；
  - 日志不可读 → `unreadable`。
- `startActivation` 返回 messageId 记为正向补充；索引未回填时用 marker 对账。
- `child-cold` 只能在“首条已受理 + header/descriptor/catalog 全部匹配”后报；否则 `creating/orphan/unknown`，不得续发。
- 坏索引只重建 catalog 能证明的映射；未决记录隔离 `unresolved`，不删不猜。临时读失败只读。

## 2. P7：root 确认只选定 attach 为补写对象，不自动补写

- 前置：`opId,childId,cutSeq,newRootId,workspaceId,status:promoting`。
- root 日志/header 已确认 → 仅说明 root 创建阶段完成；**attach 仍须单独满足**：
  - attach 操作键幂等，或独立证据证明该次 attach 已终止/未受理且不会再生效；
  - 否则保持 `promote-pending`，只读/重查，不补写。
- 终验必须同时满足：
  1. newRoot 日志/header 身份；
  2. cut 快照与约定一致（事件前缀/截止 seq；不含截止后排队/steer）；
  3. 有效权限明确（seed 可能带入 `approval:never`/sandbox/预设；新 root 策略显式，不意外继承 `never`）；
  4. 真实 Workspace `sessionIds` 含 newRoot；
  5. 截止后无 `user/message`/queue/steer 事件、无意外 `turn/start`；用覆盖创建→挂载终验的 Host 事件证据排除短暂入队/起轮；
  6. 原 child 可读/可续发；
  7. 索引提交成功。
- 观察不完整 → `unknown`/`promote-pending`，不报 `promoted`。
- “成员读回存在”只证明 attach；“成员读回缺失”不等于未 attach（可能迟到）；二者都不能单独报成功/重试。
- 重复调用不生成第二 root；不篡改 header；P7 失败即停，不降级 F。

## 3. payloadHash：最终信封生成顺序与固定向量

- 生成顺序（Host 最终写临界区执行）：
  1. 从可信绑定派生 `source`：`{kind:'sidechat',sidechatId,parentSessionId,childId,action:'deliver'}`；若兼容降级为 `{kind:'user'}`，必须先确定可见前缀 `> 来自侧聊《标题》\n`，并把前缀放入 content 后再 hash；无法绑定可信来源 → 受理前拒绝，不降级。
  2. content：按实际发送顺序取文本块；`CRLF→LF`；不 trim、不裁剪；E-lite C 不支持附件，有附件则拒绝并提示。
  3. 可见前缀放在 content 第一块；来源标记与正文在同一信封。
  4. canonicalJSON（sorted keys，UTF-8）→ SHA-256；索引只存 hash。
  5. Host 在受理前用**同一份实际信封**重算；不一致拒绝；同 ID 同 hash 返回原状态零新增；同 ID 异 hash/target/mode 拒绝。
- 固定向量测试：CRLF/LF 等价、正文变化、前缀变化、伪造 source、附件拒绝、降级 user 绑定 actual content。
- 双窗：B 窗允许发起尝试；Host 只读拒绝、零业务写入、零 inbox/转录新增；两次独立成功发送只在可写窗口；S5.1–S5.9 保留。

## 4. 授权/来源/正向路由：可直接判定的样本行

- 草稿：拒绝 pending 写入、pending 读取、追加 → 零暂存/零读取/零追加/零发送；真实编辑器打开/重挂载零追加；失败暂存仅显式追加一次。
- 冷恢复通知：在 **Host 实际父侧分发点**注入撤权/写权交接；迟到回调零唤醒、零入队；父归档/离线/撤权不唤醒；UI 提示。
- P1 父 idle/running 两行：
  - idle：child 终态 → 通知来源 → 内容/诊断 → 父 inbox/唤醒 → UI；
  - running：同一 child 终态 → 通知进入父下一步的 steer/step 证据；
  - 与首轮 caller、显式回传、C 草稿分开断言。
- P2：指定续发/冷恢复样本 → 真实模型请求；同一次工具决策 → `never` 三联（拒绝结果、零审批 dispatch、工具未执行）；模型固定；审批不可交互。
- 结构化工具结果/正文内嵌/来源兼容：给出具体输入与预期注入内容；排除范围、边界、拒绝结果。
- 来源格式兼容在受理前决定；Hash 绑定实际信封；受理后不换格式。

## 5. 关闭竞态与生命周期

- 关闭 tab 分两步：先重读 child 活动状态/版本，再释放 reference；释放前若出现新活动/状态未知/版本变化 → 保留 tab，不释放。
- 注入“最后一次重读与释放之间启动新活动”窗口；断言保留 tab/零清队列。
- P4 将慢轮完成、模型错误、停止、强退、断线重建分别映射到 D1 六条 P0，并列出旧验收替代项。
- P6 每条生命周期路径列“应释放/应保留”及观察断言：
  - tab 关闭：释放该 tab reference/计时器；保留 child 队列/writer/日志；
  - 窗口关闭：释放该窗引用；另一窗仍在用的引用/child 队列保留；
  - 禁用/卸载：不 dispose 运行中 activation；保留 child/log/index；重装恢复；
  - Host 退出：日志保留；重启 cold resume；旧 writer 释放后唯一 closer；
  - 第 N 项注册失败：逆序清理；可选入口单独失败隔离；close handler 只限实测路径。
- 实际打包 Host/Client 入口 gate 早于加载，证明不兼容依赖未被求值。

## 6. 第八轮判定点

1. 缺证规则是否已覆盖“日志可读无 marker/root 无/成员无”不再误判。
2. P7 root 确认后 attach 补写门槛/终验/事件证据是否闭环。
3. payloadHash 信封顺序/重算/固定向量/双窗是否闭环。
4. 授权/来源/P1 通知/P2 模型与 never 是否逐样本。
5. 关闭竞态/P4/P6 生命周期资源表是否闭环。
6. 是否可放行 M1。
