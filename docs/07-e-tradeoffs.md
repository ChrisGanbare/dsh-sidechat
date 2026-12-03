# E 子代理型的静态限制与产品取舍（第三轮复核后）

- 第三轮 codex：FAIL。左目录隐藏/子代理嵌入有静态依据，但 E 的三项“原生能力”与本机 rc.5 静态代码冲突。
- 本文件只记录冲突证据和可选路径；未写代码、未安装、未改 profile。

## 1. 静态证据

| 预期 | 静态事实 | 后果 |
|---|---|---|
| `delivery:'caller'` 持久且始终不通知父 | 首轮激活的 `delivery` 是 caller；但 descriptor 不保存 delivery，`restoreTarget()` 不传该值，冷恢复新激活默认 `parent`（`dsh-subagent/src/manager.ts:344-351, 887, 970-999, 1118-1134, 1234-1254`） | 首轮无父通知；**冷恢复后的轮次结束可能给父会话发 completion notice/steer**；父空闲会被唤醒，父忙会收到 steer |
| 子级模型在侧栏可改 | `/model` 与 Composer 模型 seat 对 `subagents.subagentAddress(sessionId) !== undefined` 明确禁用（`dsh-client-ui-model-selection/src/client/index.ts:129-151, 172-192`） | 侧聊内不能在线切模型；只能在 `startActivation` 时用 `agentOptions` 选；除非 Host 侧 `agent.model.select` 另开受支持路径（未验证） |
| 子级交互审批可复用 | 委派策略固定 `approvalPolicy:'never'`（`dsh-subagent/src/child-agent.ts:238-276`）；审批服务在 dispatch 前对 `never` 直接 rejected（`dsh-user-approval/src/index.ts:293-301`） | 侧聊内**没有交互审批**；需要审批的工具会被拒绝；只能使用委派沙箱内的自动权限 |
| `activation.dispose()` 只是释放 resident | dispose 走 `cancel({kind:'parent'})`（未传 keepInbox），会清 inbox（`manager.ts:222-227, 1038-1077`） | 不能拿 dispose 当“关闭视图”；会丢队列。视图关闭只 release reference；停止用 `interruptByUser`（keepInbox） |
| 发送失败就没有 child/父写入 | 宿主先 materialize，再提交 prompt，再写父 catalog/确认 activation，插件最后写索引（`manager.ts:369-419, 1265-1312`） | 失败可留下 child 日志、已入队消息、父 catalog；必须**先持久预留 opId→sidechatId→childId**，再按原 ID 对账，不能假设无副作用 |

## 2. 可选路径

### E-lite（推荐，若“不污染左目录”是硬指标）

- 保留 E：左目录隐藏、原生转录/流式/工具、父 subagent catalog 可见。
- 明确降级：
  - 模型在**创建时**选择（`agentOptions`/预设），侧聊内不提供在线切换；显示“模型已固定，切换请新建侧聊”。
  - 交互审批不可用；侧聊在委派沙箱内运行；需要审批的工具会失败，并提示“请到主会话执行”。权限预设（auto/full）在创建时继承；不在线改。
  - 冷恢复后父会话可能收到 completion notice/steer；UI 提示“恢复后的轮次可能通知主会话”。若无法接受，需在冷恢复后改用 Host 自定义发送（E-plus）。
  - F：用“提升为独立会话”满足保存到 Workspace；侧聊本身不 attach。
- 代价：D 的“模型/权限可见可改”只满足“可见/创建时可选”，不满足“在线可改”；需要用户确认范围缩小。

### E-plus（隐藏 + 尽量补回原生能力，风险高）

- M1 探针：
  1. Host 侧 `agent.model.select(child)` 是否能把子级模型改为下一次请求（绕过 UI 禁用）；
  2. Host 侧 `ctx.approval.setPolicy(child, parentPolicy)` 是否能把 `never` 覆盖为可交互（改变委派安全策略）；
  3. 冷恢复后自定义 host send（`agents.resume`+`followup`，或 `subagents.sendMessage`）是否避免父通知；
- 任一不可行 → 回 E-lite 或 D。不能把“探针可能成功”写成承诺。

### D（root 会话，完整原生能力，左目录可见）

- root Session + 原生 Composer/模型/审批/队列全部可用；B 的“不污染左目录”不成立（会出现在「未分组」）。
- 如果用户更看重 D 的“模型与权限在侧栏可见可改”，D 是唯一不降级的路径。

### Hybrid（E 隐藏 + 需要完整能力时提升）

- 侧聊用 E-lite；需要在线切模型/交互审批/长时间工作时，点“提升为主会话（独立快照）”，在 root 会话里继续；原侧聊保留。
- F 的“保存”和 D 的“完整能力”在提升后满足；侧聊阶段仍是降级能力。

## 3. 需要用户拍板

1. **E-lite 的能力降级**（模型创建时固定、无交互审批、冷恢复可能通知父）是否接受？
2. 还是让 M1 先探 E-plus 的 Host 覆盖路径（模型 select / approval setPolicy / 冷恢复自定义发送），失败再回 E-lite/D？
3. 还是改选 D（root 会话，完整原生能力，左目录「未分组」可见）？
4. F 的“保存到来源 Workspace”是否接受“提升为独立会话”的快照语义（P7 是否 v1 强制）？
5. 父 subagent catalog 可见是否明确接受（E 的代价）？

## 4. 当前建议

- 如果“不污染左目录”是不可让步的：选 **E-lite + 提升**，并把 D 的能力降级写进 README/验收；不要承诺在线切模和交互审批。
- 如果“模型/权限可见可改”是不可让步的：选 **D**，接受「未分组」可见；这是唯一不降级的路径。
- 如果愿意用 1–2 天探针换更好结果：选 **E-plus 探针**，明确失败回退，不把探针当承诺。
