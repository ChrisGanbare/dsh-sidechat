# Changelog

## 0.1.1 — 2026-12-04

A-实践版可靠性修复（codex 定向复核 PASS）：

- 单写者事务索引：create/promote/retry/abandon 统一提交，reserved/started 分离；未知状态不自动创建第二个 child/root。
- 启动对账只读证据；激活消息 ID 优先，其次完整 prompt（允许其前有记忆/系统注入消息）；不自动换 Workspace、不自动建 Workspace；v0.1.0 无 prompt 记录可用 messageId 保存。
- child composer 的「侧聊」按点击时查询父会话，新建草稿不再继承 child 上下文；child 工具条增加保存目标 Workspace 选择器。
- 主会话草稿插入在 composer 暂不可写时定时重试，且只在目标 composer 持有焦点时补插；激活已发起但 ID 未落盘时不退回 prompt 匹配。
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
