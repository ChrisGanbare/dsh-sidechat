# Changelog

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
