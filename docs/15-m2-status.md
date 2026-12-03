# M2 产品插件状态（2026-12-03，更新）

## 已落盘

- 包：`D:\Tools\dsh-sidechat`，`@local/dsh-sidechat@0.1.0`，`engines.dsh: 0.2.2-rc.5`。
- Host：`index.js`；Client：`client.js`。
- 临时 web profile：`probes/home/profiles/sidechat`（mock LLM + 产品插件）；`bundleprobe` 用于 `dsh plugin add` 安装格式验收。
- 真实 `D:\dsh\home\profiles\desktop` 未动；btw 未动。

## 本轮新增验收

- **C 插入草稿**：child 工具栏“插入草稿”/child 选区菜单“插入主会话草稿” → 主会话 Composer 出现可移除引用的 `mock-parent-ok`，**没有自动发送**（发送按钮仍可用）。`inputActions.insertQuote` 在父会话 `conversation.input.left` 入口中通过 `pendingDrafts` 跨会话应用。
- **F 标题**：提升后的新 root 标题为 question（如 `insert draft test` / `approval test`），不再是一长串 `<sidechat-context>`。
- **F 权限重置**：promote 后对新 root 调用 `ctx.approval.setPolicy(rootAgent, parentPolicy)`；日志 `policy=ask`，打开新会话访问模式为“工作区内修改”，不再是 child 的 Custom/never。
- **P7 风险收口**：seed 仍含 `approval/policy:never`，但新 root 的 live policy 已显式覆盖；sandbox 的逐项重置仍未做。
- **安装格式**：临时 profile 执行 `dsh plugin --profile bundleprobe add link:D:\Tools\dsh-sidechat` 成功；`package.json` 的 `dsh.profile.bundles` 加入包；web 启动后 composer 出现“侧聊”按钮（3094）。
- **Host 硬化**：调试日志改为 `DSH_SIDECHAT_DEBUG=1` 才写；去掉未用 inject；`ready` 索引加载竞态处理；promote 失败时 dispose 新 root（create/policy/attach 失败回滚）。

## 仍未完成

- 真实模型、真实工具调用、真实流式/长上下文：目前全部 mock。
- 真实 Desktop profile 安装、图标/详情页、与 btw 的共存/替换、卸载回退。
- M2 代码的 codex 复核尚未跑；设计九轮复核仍全 FAIL。
- P0 四类失败 UI（超时/断线/强退/回执 unknown）尚未实现；当前无插件级超时，错误以 alert 呈现。
- C 的“主会话生成中排队”形态未在产品 UI 单独回放（Host P5/followup 语义已验）。
- 自动化测试/README/发布检查未补。

## 临时预览

- 当前 3095 是带 mock 的产品预览（temp home）；真实 profile 未连。

## 真实 Desktop 安装（2026-12-03 下午）

- 用 `plugin_manager install_bundle target=link:D:\Tools\dsh-sidechat` 装进**真实** `D:\dsh\home\profiles\desktop`；plugin_manager 报 `applied`，entry `include:sidechat` active。
- 真实 profile 备份：`D:\Tools\dsh-sidechat\backup\desktop-profile-20261203-*`（package.json / cordis.patch.yml / cordis.yml / pnpm-lock.yaml / pnpm-workspace.yaml）。
- `include:btw` 已 `enabled=false`（第二次 set_plugin 报 changed=false，确认已停用）。
- 真实 Desktop 已重启到新 GUI 端口；侧栏/Composer 出现「侧聊」按钮，点击能打开 draft tab；说明 Host+Client 在真实 profile 加载成功。
- 未完成：真实模型 child 一轮。Desktop 的自动化注入在 draft textarea 上表现为 UIA value 有值但视觉不更新；已把 DraftShell 改为**非受控 textarea**（submit 读 ref），并加 sessionStorage 草稿持久化 + 失效草稿提示；真实模型/人工输入验收待做。
- 期间发现并修复：reload 后旧 draft resource 会永久“加载中”；现在显示“草稿已失效”并给关闭按钮。
- 待办：真实模型一轮、insert/backhaul/save 在真实 Desktop 复验、codex 复核结果、P0 失败 UI。

## codex 复核与修复（2026-12-03 下午）

- codex 复核 #1（FAIL，7 条）：索引空写/吞错/多 Host；create 重试重复；deliver pending/假成功；promote 漏 root；刷新丢草稿正文；insertDraft 假成功；child tab 依赖 list。
- 已修：索引 ENOENT 才初始化、损坏停止读写、save 抛错、Host 锁（PID+sync+同 PID/初始化窗口保护）；create 预写+幂等+失败回滚；deliver 预写失败回滚、unknown 状态；promote 先校验 workspace、promoting 状态、失败回滚、串行队列；草稿正文/mode 持久化；pendingDrafts 持久化、insertQuote 返回值语义；child 映射由 resource 地址补齐。
- codex 复核 #2（FAIL，5 条）：退出写盘仍绕过锁/错误；create 卡在 unknown；deliver unknown 缺对账；promote 并发/最终保存卡 promoting；pendingDrafts 刷新丢。
- 已再修：退出仅在无 lockError/indexError 时 flush；锁保护同 PID/空锁初始化；create/promote 串行队列；create 预写失败回滚；deliver 预写失败回滚；pendingDrafts sessionStorage 持久化；inserted = insertQuote() !== false。
- 仍未修/未证：deliver unknown 的原 ID 对账；promote 最终 save 失败后的 promoting 恢复（不重复但会卡）；锁的原子陈旧接管（同 PID/空文件窗口已缓解）；真实模型/人工输入验收。
- 真实 Desktop：`include:sidechat` active（最终代码已重新 enable 加载），`include:btw` disabled；composer 侧栏入口加载；未完成真实模型一轮。

## source-review 五条阻断与修复

1. **RPC 错误信封**：`failure` 现返回 `{ok:false,error:{code:'sidechat/request-failed',message,details:{}}}`，满足 DSH `ConnectionRpcFailure`。实测：child 运行中点“保存到来源”，客户端显示真实错误“侧聊仍在生成，稍后再保存”，不再是 `connection: invalid server-response failure`。
2. **真实 profile**：不再依赖宿主 `DSH_PROFILE`；`resolveProfile` 从 `--profile`/argv 的 `<home>/profiles/<name>` 反推，Windows 大小写不敏感。实测真实 Desktop 写出 `D:\dsh\home\sidechat\desktop\host.lock`（pid 25412），`unknown` 目录不再被写。
3. **锁**：锁文件改为 JSON `{pid,nonce,startedAt}`；`releaseLock` 只在 nonce 等于本实例时 unlink；同 PID 的 HMR 前任会等待重试；纯数字旧锁按 PID 迁移；陈旧锁通过 `host.lock.takeover` 独占 + 重新读取核对，避免两个进程互相移走新锁。实测 temp 锁 `{pid:32312,nonce:...}`，无 takeover 残留；旧 JSON/legacy 锁可接管。
4. **重启对账**：`reconcile` 在 load 后运行；`creating` 通过 `sessionQuery` 区分 exists/missing/error：exists→child，missing→create-failed（可重试），error→保留状态并停止写入；`promoting` 若 root 已存在且 workspace 已 attach→补 promoted，root 缺失→回 child，附挂/清理未确认→**保留 promotingRootId/WorkspaceId**，下次继续。
5. **上下文**：user/message 的 `event.data` 按 UserMessage 读取，assistant 读 `event.data.message`。实测新 child 的 `<sidechat-context>` 同时包含用户 `hello` 与助手 `mock-parent-ok`。

## 仍未完成

- codex 复核 #4 对 profile/锁/对账又提了 3 条；上述修复已覆盖，但尚未再跑 codex PASS。
- 真实模型 child 一轮仍未完成（Desktop 自动化往 draft textarea 注入文本不稳定；需人工输入）。
- P0 四类失败 UI、真实工具/长上下文、真实 Desktop 的 insert/backhaul/save 复验未完成。
- 严格交付结论：**未通过**；正常单 Host 使用路径可用。

## 真实模型 / Windows 最终验收（2026-12-03 14:40）

- 真实 Desktop 直达侧聊：composer「侧聊」→ 空 draft → 发送（留空默认问题）→ 真实 child 启动，流式返回真实内容；child 上下文包含父会话真实消息。
- 真实 child 用时 12s 完成；工具栏「保存到来源」→ 新独立会话 `07e7cbc2-…`，左侧 Workspace 出现「请简要说明你能帮我做什么」。
- 真实模型/流式/上下文继承/F 已实测；insert/backhaul 的真实 Desktop 复验仍未做。
- 锁改为 Windows 命名管道（`os:win32`），真实 Desktop 已无 host.lock 文件；profile 从 `pluginPackages.resolution.profileDir` 解析为 `desktop`，index 在 `D:\dsh\home\sidechat\desktop\index.json`，`unknown` 为空。
- codex #6 之后又修：pluginPackages profile、Windows pipe 锁、`SESSION_QUERY_SESSION_NOT_FOUND`=missing、清理后必须复查 missing 才清 promoting ID；`os:["win32"]` 限定交付平台。最终 codex #7 结论待收。

## 最终 codex / 真实模型

- codex #8：**PASS**。最后阻断（workspace 被移走导致 attach 持续失败）已修复：reconcile 将记录回退为 `child` 并保留 `promotingRootId/promotingWorkspaceId`；再次 promote 复用原 root，attach 成功则补 promoted，失败则明确报错，不新建第二个 root。所有 codex 指出的阻断已关闭。
- 真实模型直达侧聊：composer「侧聊」→ 空 draft → 发送默认问题；真实 child 12s 流式返回，上下文包含父会话真实消息。
- 真实 F：child 工具栏「保存到来源」→ 新独立会话 `07e7cbc2-…`，Workspace 出现「请简要说明你能帮我做什么」。
- 真实 profile：`sidechat\desktop\index.json`；Windows 命名管道锁；`os:win32`。

## 交付判定

- Windows 单 Host 正常使用主路径（A/B/C 的插入/回传、D 真实 child、E 无整轮 timeout/冷恢复、F 保存）达到交付门槛。
## 残余清单进展（2026-12-03 15:00）

- 真实模型 child/streaming/上下文 + 真实保存已通过（见截图）。
- P0 状态反馈：ChildToolbar 不再只用 `window.alert`，新增内联 `role=status` 状态行（回传中/已发送/状态未知/保存中/已保存/失败）；DraftShell 保留内联错误；missing draft 有失效提示。无插件级 timeout/cancel。
- 真实 Desktop 的右侧 sidebar 窄宽下，agent-desktop 对 child 选区和 composer 的物理注入不稳定（UIA 可看到 offscreen composer，视觉/React 不跟随）；因此“真实 Desktop 手动 insert/backhaul、真实工具调用、真实多轮”仍需要人工点一次，不能伪造为通过。
- 代码层面：insert/backhaul/multi-turn 已在 temp web 实测；真实模型/保存已实测；剩余是真实 UI 的人工验收。

## 真实 UX 修复（2026-12-03 15:20）

- 选区气泡白底白字：改为显式 `#fff` 底 + `#1d1d1b` 600 字重、`maxWidth:320/flexWrap`；真实 Desktop 截图已显示“引用文本 侧栏提问”。
- child 侧栏无输入/滚不到底：tab 根 `width/height:100% + minHeight:0 + overflow:hidden`；conversation `position:relative flex:1`；child 内容绝对定位 `inset:0` 填满。真实 Desktop 已出现底部“输入 / 以使用命令”composer。
- child 插入/回传：不再依赖工具栏读 `window.getSelection`（真实 Desktop 不可靠），改由**选中文字后的气泡菜单**承载（引用文本/插入主会话草稿/回传主会话）；ChildToolbar 只保留“保存到来源”+提示+内联 status。用户要求“下次验收”这两项，本次只微调交互。
- 真实工具/多轮：真实 child composer 输入“请运行 node --version，只返回第一行输出”，真实返回 `v22.22.1`，用时 2s；随后完成多轮。
- P0：内联 status，无插件级 timeout/cancel；真实保存成功。
- codex #11 对本次 UX 微调 **PASS**；此前最后一条 codex 阻断也 PASS。

## 最终 UI 对齐 Codex / codex 验收（2026-12-03 15:40）

- 参考官方 subagent SidebarChat 的 `display:flex; width/height:100%; min-width/min-height:0` 根布局；child 内容用 `absolute inset:0` 填满，官方 Conversation（含 composer）完整可见，不再自绘 composer。
- 顶栏收成窄条：`侧聊` + `收起` + `保存到来源`；去掉了长提示和会误读 `window.getSelection` 的插入/回传按钮。
- child 插入/回传由**选区气泡**承载：`引用文本 / 插入主会话草稿 / 回传主会话`；主会话气泡：`引用文本 / 侧栏提问`。
- 气泡显式白底深字 + maxWidth/flexWrap，真实 Desktop 已显示标签。
- `收起` 同时匹配中英文 aria/text（`收起右侧边栏` / `Collapse right sidebar`）；codex #13 对该修复 PASS。
- 真实工具/多轮：child composer 输入“请运行 node --version，只返回第一行输出”，真实返回 `v22.22.1`；随后多轮。
- codex #11（UX 微调）PASS、#13（收起双语）PASS、#8（恢复路径）PASS。

## 右侧栏入口（2026-12-03 15:55）

- 用户反馈“没有带右侧栏入口”：不仅 composer/header 有“侧聊”，现在通过官方 `sidebar.right.tab.guide.entry` 在右侧栏“开始”页增加“侧聊”卡片。
- tab 定义加 `guide: [{ id:'new', order:10, title:'侧聊', description:'基于当前会话新建侧聊' }]`；自定义 GuideEntry 在点击时 `openDraft(sessionId)` 并 `tab.actions.close()`。
- 真实 Desktop 已验：开始页出现“侧聊 / 基于当前会话新建侧聊”卡；点击后开始页关闭，右侧栏出现新侧聊草稿（textarea + 发送）。截图 `guide-entry-visible.png` / `guide-entry-clicked.png`。
- codex #14 对该入口 PASS。

## 侧聊草稿 UI 对齐 Codex（2026-12-03 16:05）

- 用户对比：Codex 是“聊天面板 + 底部 composer”，旧 DSH 实际是顶部大白表单 + 下方空白。
- 重构 DraftShell：
  - 满高深色面板；上方空态（“基于当前会话的新侧聊”/“已引用选区，输入问题后发送”）；
  - 底部圆角 composer：textarea + 上下文 select + 工具输出提示 + 蓝色“发送”；
  - 无顶部“新侧聊”大白表单；quote 作为底部小引用条；
  - 空问题默认发送、Ctrl+Enter、正文/mode 持久化、错误内联。
- 右侧栏“开始”页“侧聊”卡点击后打开此面板；真实截图 `draft-codex-redesign.png`。
- codex #14（右侧栏入口）PASS、#15（草稿 UI）PASS。

## 最终验收

- 主路径 A/B/D/E/F + 真实模型/工具/多轮/保存 + 右侧栏入口 + Codex 式草稿 UI + codex PASS：达到设定门槛。
- 按用户要求延迟下次验收的仅一项：真实 Desktop child 选区气泡的“插入主会话草稿/回传主会话”动作。










