# 设计 v3.5：身份绑定、重试许可、终态裁决（第六轮复核后）

- 只修第六轮 5 类阻塞；v3.4 其余合同继续有效。
- 用户范围不变（E-lite、停止当前活动、单写窗口、C 插入草稿+排队、冷恢复自动回送回答/诊断、P7 进 v1）。
- 未写代码、未安装、未改 profile。

## 1. 首条身份：marker + hash，解决“Host 已受理、索引未回填”窗口

- 首条 prompt 文本中嵌入随机 `firstPromptMarker`（UUID，形如 `[[sidechat-first:<uuid>]]`），并计算 `firstPromptHash = SHA-256(canonical{marker,parentSessionId,sidechatId,childId,label,contextMode,contextSnapshot,selection,question})`。
- 预写索引 `opId→{sidechatId,childId,marker,hash,status:'creating'}`，**先于** `startActivation`；`marker` 是 Host 可独立查回的首条操作标识，不依赖 `startActivation` 返回的 messageId。
- 对账时读 child 的第一个 user/message 事件文本：
  - 含 marker → 首条已受理；
  - 无 marker 且日志可读 → 首条未受理；
  - 日志不可读 → `unreadable`，保持 unknown。
- `startActivation` 返回的 messageId 只作补充证据；索引未回填不影响 marker 对账。
- 父 catalog 命中后仍须核对 child header + descriptor + 首条 marker，才可补索引并报 `child-cold`。
- 坏索引只重建 catalog 能证明的映射；无法证明的未决记录隔离（`unresolved`），不删除、不猜。
- FMEA #14 的“移除记录”对象 = 插件 index 记录，不是 child 日志；仅当用户明确确认 + child 日志不可读/不存在 + 无 pending delivery + 无 catalog 引用时才移除；临时读失败只读，不改状态。

## 2. P7 终态裁决：`promoted` 只能在全部终验后

- 副作用前持久绑定 `opId,childId,cutSeq,newRootId,workspaceId,status:'promoting'`。
- `promoted` 必须同时满足：
  1. 独立读回 newRoot 日志/header，id 正确；
  2. cut 快照与约定一致（事件前缀/截止 seq；不包含截止后排队/steer）；
  3. 有效权限明确（seed 里可能带入 `approval:never`/sandbox/预设；新 root 策略必须显式，不能意外继承 `never`）；
  4. 真实 Workspace `sessionIds` 含 newRoot；
  5. 截止后无 `user/message`/queue/steer 事件、无意外 `turn/start`；
  6. 原 child 仍可读/可续发；
  7. 索引提交成功。
- 缺失任一项 → `promote-pending`/`unknown`，不报成功。
- 创建/attach 结果不明：
  - 只有宿主保证“原操作键+原参数幂等”，或独立证据证明前次请求已终止/未受理/不会再生效，才允许沿原绑定补写；
  - root 日志出现但 attach 成员缺失 → 只补 attach；成员已存在只证明 attach 阶段，不证明 root 创建/快照/权限；
  - `sessionIds` 读回缺失不等于未 attach（可能迟到生效），保持 pending 并重查；不得新建第二个 root。
- “终态队列为空”不能证明期间从未入队/起轮；用事件日志中的 `user/message`/`turn/start`/queue 事件核对。

## 3. 回传：payloadHash 规范化与重复样本

- `payloadHash = SHA-256(canonicalJSON({action:'deliver', sidechatId, targetSessionId, mode:'followup', content:[{type:'text',text}...], source:{kind:'sidechat',sidechatId,parentSessionId,childId,action}}))`。
- 规范化顺序：先按实际发送顺序取 content blocks → 只保留文本（E-lite C 不支持附件；有附件则拒绝并提示）→ 统一换行/不裁剪 → sorted-key JSON → UTF-8 → hash。
- Host 在最终写临界区用**实际受理的 content/source**重算 hash；不一致拒绝。索引只存 hash，不存正文。
- 同 ID 同 hash → 返回原状态、零新增；同 ID 异 hash/target/mode → 拒绝。
- 样本拆分：
  - S5.1 双窗：窗口 B 允许发起尝试；Host 必须以只读拒绝、零业务写入、零 inbox/转录新增；两次独立成功发送只能发生在可写窗口。
  - S5.2 同 ID 重放；S5.3 同 ID 异载荷；S5.4 一次发送意图内的重复点击（同 ID，不双投）；S5.5 两次明确点击（两个 ID，两条消息）；S5.6 显式新 ID 重发（明确可能重复）；S5.7 认领后 `user/message` 前断点（Host 命中记录、内部 claim vs user event、双查无、跨重启 unknown、同 ID 重查零新增）；S5.8 撤回竞态；S5.9 草稿：真实编辑器打开/重挂载零追加；失败暂存；仅显式追加一次；授权覆盖暂存读/写/追加。
- 排队/起轮/入模分别用 inbox 事件、`turn/start`、真实模型请求；不以 UI/accepted 代替。

## 4. 停止与生命周期

- 停止结果必须关联：Host 执行停止时的活动 turn、该次停止产生的持久终态、保留的队列 ID。
- 只有回执 → unknown；轮次结束但归因不明 → unknown；不自动重试。
- 组合关闭：停止后重读 child 当前状态；有新活动/无法确认 → 保留 tab；不 dispose；替代旧“停止并关闭”条款。
- P4 拆开：慢轮正常完成、模型错误、停止、强退、断线重建、seq 缺口、writer-held；逐项映射 D1 六条 P0；旧在线切模/交互审批/取消本轮/卸载行为标明替代。
- P6：实际打包 Host/Client 入口 gate 早于加载并证明不兼容依赖未被求值；必需项第 N 项失败逆序清理；可选入口单独失败隔离；tab/窗口/禁用/卸载/重装/Host 退出逐路径核对引用、计时器、activation、writer、队列、日志；close handler 结论只限实测路径。

## 5. 授权与来源逐样本

- 增加草稿 pending/读/追加授权：拒绝时零读取/零追加/零发送。
- 撤权与写权交接分别注入“入口校验通过、实际副作用前”；最终写临界区重验；旧持有者晚到回调必须被拒。
- 冷恢复自动父通知按当前授权路由：父归档/离线/撤权 → 不唤醒、不入队；UI 提示；通知内容/落点属于 P1 正向断言。
- 结构工具结果排除范围、正文内嵌边界、来源格式受理前兼容/拒绝，写入 P1/P2/P3 样本。
- P1 分开父 idle/running 的通知正向预期：绑定 child 终态、通知来源、回答/诊断内容、父侧落点、UI；区分首轮 caller、显式回传、C 草稿。
- P2 将实际模型路由与 `never` 三联（拒绝结果/零审批 dispatch/工具未执行）绑定到指定样本；审批测试必须到工具决策点。

## 6. 伪声明修正

- 双窗：B 窗允许发起尝试，但 Host 拒绝且零业务写入；两次独立成功发送只在可写窗口。
- `firstPromptHash` 不是唯一身份；`firstPromptMarker` 才是 Host 可查回的首条身份；hash 只校验内容。
- P7 成员读回只证明 attach 阶段；“查无”不等于未受理；`promoted` 必须过全部终验。
- 其余同 v3.4 §8。

## 7. 第七轮判定点

1. marker 方案是否足以覆盖“已受理、索引未回填”窗口；是否还有 Host 无法查回的首条路径。
2. P7 终验是否足以防止“阶段成功报 promoted”；创建/attach 不明时的补写许可是否明确。
3. payloadHash 规范化/重算/附件拒绝是否可执行；S5.1–S5.9 是否覆盖重复/双窗/撤回/草稿。
4. 停止终态/组合关闭/P4/P6 生命周期是否还有只列场景无断言。
5. 授权/来源/P1 通知正向/P2 模型与 never 是否逐样本。
6. 是否可放行 M1。
