# dsh-sidechat

DSH 自研侧聊插件：在主会话里划词，或从 composer / 会话 header / 右侧栏直接打开一个侧边聊天。侧聊使用真实的 continuable subagent，不会把主会话卡住；可以把结论回传来源会话，或保存为独立的 Workspace 会话。

## 要求

- DeepSeek Harness Desktop `0.2.2-rc.5`
- Windows（当前 `os: ["win32"]`）
- 与旧的 `dsh-btw` 互斥：两者都占据 quote 菜单，安装后请停用 `dsh-btw`

## 安装

本地开发：

```powershell
dsh plugin --profile desktop add link:D:\path\to\dsh-sidechat
```

从 GitHub（发布后可用）：

```powershell
dsh plugin --profile desktop add git+https://github.com/ChrisGanbare/dsh-sidechat.git
```

安装后在插件管理里启用本插件，并停用 `dsh-btw`；刷新/重启 DSH 后生效。

## 使用

### 划词

在主会话选中文字，气泡提供两个动作：

- **添加到对话**：把选区放回主会话草稿，不发送。
- **在侧边聊天中提问**：在当前主会话下创建一个侧聊草稿，选区作为上下文。

侧聊里的选中文字气泡提供：

- **添加到对话**：把选区放回侧聊 composer。
- **插入主会话草稿**：写入来源会话草稿，不发送。
- **回传主会话**：作为 `【侧聊回传】` 用户消息发送给来源会话。

### 直达

三个入口：

- composer 左侧的「侧聊」；
- 会话 header 的「侧聊」；
- 右侧栏「开始」页的「侧边聊天」卡片。

草稿标题按主会话递增：`侧边聊天 1`、`侧边聊天 2`……  
上下文始终绑定左侧主会话的最近一轮；不使用「最近一轮/全部/不继承」下拉。

草稿底部 composer：

- 输入框 placeholder：`基于左侧主会话提问`
- `+`：新建另一个同源侧边聊天
- `发送`：文本为空时不可点击；`Ctrl+Enter` 发送

### child 侧聊

child 使用官方 Conversation/Composer，可继续多轮。顶部窄条提供：

- `+`：新建同源侧边聊天
- `收起`：收起右侧栏
- `保存到来源`：seed 独立 root 并 attach 到来源 Workspace

关闭 tab 只释放引用，不 cancel child；索引在 `$DSH_HOME/sidechat/<profile>/index.json`。

## 可靠性（A-实践版）

- 当 child/root 创建或 Workspace 附挂已经发起、结果未知时，**不会自动重试**，也不会自动创建第二个 child/root；界面显示“待人工处理”，提供“重新检查/放弃并新建”。
- `reserved`（确定尚未调用宿主）可以安全重做；`started`（已调用宿主）只接受用户显式重试。
- 创建 child 成功后草稿**不会自动关闭**，需用户点“打开侧聊”或“关闭草稿”；打开失败时草稿保留。
- 回传只报告 `unknown`：DSH 当前没有持久化回执，插件不显示“已发送”。同一操作 ID 不会重复入队。
- `list`/`health` 不被单条启动对账阻塞；每条侧聊有独立操作队列。
- 如果文件系统或宿主查询永久挂起，旧 Host 会保持索引锁，接替 Host 可能暂时无法服务；这是为避免旧写者覆盖新索引的显式安全取舍。

完整保证、非保证和故障注入用例见 [docs/RELIABILITY.md](docs/RELIABILITY.md)。

## 设计

- Host `index.js`：`/sidechat` RPC（create/list/deliver/promote/retry/abandon/health）；`subagents.startActivation`（spawn/caller）；`agent.followup` 回传；`agents.create` + `workspace.attachSession` 保存；无插件级整轮 timeout。
- Client `client.js`：ModuleLoader；`sidechat` resource（draft/child）；`sidebar.right.pane.tab`；`sidechat.chat.conversation` 本地 slot；`conversation.chat.text-interaction` 划词菜单；composer/header 入口；child 用官方 Conversation embedding。
- 图标：`icon.svg`；locale：`locale/{en,zh}.json`。

## 已知限制

- 回传状态只有 `unknown`；DSH 0.2.2-rc.5 没有持久化回执。
- 文件系统 `mkdir`/`rename` 或宿主查询永久挂起时，旧 Host 会保持锁，接替 Host 可能无法及时启动；不进行不安全的锁接管。
- child 模型创建时固定，无在线切模。
- child 审批委派为 `never`；需要审批的工具会失败，应回主会话处理。
- 冷恢复可能把 child 结果/诊断自动发回父会话（已实测）。
- 关闭 tab 不 dispose child；插件卸载后 child 留给 subagent manager。
- Host 单可写窗口；跨窗口同一 sidechat 不支持。
- 回传 v1 是 followup 队列，不是 steer；主会话生成中会在下一轮排队。
- 保存后的新 root 继承历史事件；approval 重置，sandbox 逐项重置仍未做。
- 保存到 Workspace 需要来源会话的 cwd 或指定 workspace。

## 市场

本仓库是 DSH bundle 源码；插件市场使用格式 1 的 JSON 索引，没有官方中央商店。发布时：

1. 给 GitHub 仓库加 `dsh-plugin` topic（支持自动抓取的市场会索引公开仓库）；
2. 保留完整 40 位 commit SHA，市场条目使用 `git+<repo>.git#<sha>`；
3. 索引条目可回退到本 README 作为详情文档；
4. 本仓库自带自托管索引：`https://raw.githubusercontent.com/ChrisGanbare/dsh-sidechat/main/market/index.json`，可添加到 DSH 插件市场的 Index sources。

## 开发

```powershell
node --check index.js
node --check client.js
```

测试与验收记录在 `docs/`（本仓库不包含本地 `probes/`、`backup/`、`tools/`）。
