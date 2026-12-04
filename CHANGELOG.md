# Changelog

## 0.1.3 — 2026-12-04

- 保存目标锁定到实际 Workspace；保存期间禁用切换，保存成功后在重开/原有独立会话场景也不会锁定错误目标。
- 失效 Workspace 不静默回退；旧列表响应按请求代际丢弃，不会清除失效标记。
- pending 选区按块去重；主会话「添加到对话」会补插先前暂存内容；插入失败保留暂存并明确提示。
- 保持 v0.1.2 的 close-confirm、目录 stat→create 竞态限制与显式插入策略。

## 0.1.2 — 2026-12-04

- Workspace 保存目标显示名称与路径，失效目录不再静默回退来源；已保存后锁定选择，避免误报保存到其他 Workspace。
- pending 选区按块去重；自动补插降级为用户显式触发，失败保留暂存，不抢焦点。
- 目录在 `stat` 与 root 创建之间消失的竞态写为显式限制；发布文档明确 tag 解析后的 40 位代码 SHA。
- 关闭右侧栏标签前增加确认（草稿/child 保留）。

## 0.1.1 — 2026-12-04

A-实践版可靠性修复（codex 定向复核 PASS）：

- 单写者事务索引：create/promote/retry/abandon 统一提交，reserved/started 分离；未知状态不自动创建第二个 child/root。
- 启动对账只读证据；激活消息 ID 优先，其次完整 prompt（允许其前有记忆/系统注入消息）；不自动换 Workspace、不自动建 Workspace；v0.1.0 无 prompt 记录可用 messageId 保存。
- child composer 的「侧聊」按点击时查询父会话，新建草稿不再继承 child 上下文；child 工具条增加保存目标 Workspace 选择器。
- 主会话草稿插入仅在用户显式「添加到对话」时执行；插入失败时保留暂存，不再自动定时补插，避免抢焦点。激活已发起但 ID 未落盘时不退回 prompt 匹配。
- 默认保存失败后复用记录的原 Workspace 目标；Workspace 目录使用 DSH 的 `path` 字段创建 root。
- 草稿创建 child 后不自动删除；提供“打开侧聊/关闭草稿”；失败提供“重试恢复/放弃并新建”。
- 回传只返回 `unknown`；重复操作 ID 不重复入队；来源会话离线也返回 unknown 而不是 RPC 错误。
- 索引锁按 `realpath` 规范化；关闭后拒绝新提交，悬挂写/查询时保持锁，不把旧写者放给新 Host。
- 新增 `tests/fault-injection.mjs`（9 项）和 `docs/RELIABILITY.md`。

## 0.1.0 — 2026-12-03

首个公开版本。

- 划词菜单：`添加到对话` | `在侧边聊天中提问`
- 三个直达入口：composer、会话 header、右侧栏「开始」页「侧边聊天」卡片
- 草稿按主会话递增命名：`侧边聊天 1`、`侧边聊天 2`……
- 上下文自动绑定左侧主会话最近一轮；空态禁止空发送
- child 使用官方 Conversation/Composer，可继续多轮
- child 工具条：`+` 新建、`收起`、`保存到来源`
- 回传：插入主会话草稿、回传来源会话（followup 队列）
- 保存：seed 独立 root 并 attach 来源 Workspace
- Host 无插件级整轮 timeout；索引持久化在 `$DSH_HOME/sidechat/<profile>/index.json`
- Windows Desktop、DSH `0.2.2-rc.5`
