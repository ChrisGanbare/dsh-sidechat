# 侧聊全量测试报告（2026-12-03）

## 范围与环境

- 插件：`dsh-sidechat` `v0.1.0`，commit `3b25d09ccb82036ac0c92acba3717308407e3a47`
- 环境：Windows Desktop，DSH `0.2.2-rc.5`
- 预期目标：Codex 侧边聊天业务逻辑与交互
- 源码审查：codex 子代理，只读，本地 v0.1.0；GitHub 远端不可用，审查以本地提交为准
- UI 自动化：agent-desktop，真实 Desktop 窗口；本轮未重启 DSH

## 结论

**FAIL。**

源码审查有 **3 个 blocker**，业务闭环在索引持久化、保存失败重试、单条坏记录恢复上不成立。UI 主线中划词、草稿、命名、加号、空发送、placeholder 可用；但空主会话仍暴露 composer「侧聊」入口，child 创建/回传/保存在本轮未完整走通，且源码审查指出多条 major 交互缺陷。

## codex 源码审查

### Blocker

1. **卸载可绕过管道锁并覆盖索引**：第二个 Host 等锁时禁用插件，退出回调可能在错误变量未设置时把空索引写回；持锁 Host 也可能在写入在途时释放锁，旧请求覆盖新持锁者。`index.js:201`、`index.js:608`
2. **保存附挂失败后重试另建 root**：新 root seed 落盘后附挂失败，代码清除 `promotingRootId`；下次保存生成第二个 root。启动恢复分支遇到原 Workspace 消失也可能卡旧 ID。`index.js:373`、`index.js:431`、`index.js:471`
3. **一条未完成记录可瘫痪整个 profile**：启动对账时任一 `creating`/`promoting` 历史读取失败，共享 `ready` 拒绝，连 `list`/`health` 都失败；重启会再次卡住。`index.js:510`、`index.js:535`、`index.js:581`

### Major

1. 等待创建时切换主会话，child 可能出现在错误的右栏；草稿已删。`client.js:224`、`client.js:323`
2. child composer 的「侧聊」把 child 当来源，上下文/回传目标偏离左侧主会话。`client.js:309`、`client.js:443`、`index.js:241`
3. 关闭后没有插件内重开原侧聊的路径；只能通过原生子代理目录，缺少保存/回传绑定。`client.js:517`、`client.js:548`、`client.js:606`
4. 创建恢复可能把未提交的首问当成功并删草稿；同 ID 改题会返回旧 child。`index.js:221`、`index.js:499`、`client.js:331`
5. 回传可能在持久化前报 accepted；未知重试会生成新 UUID 重复入队。`index.js:325`、`index.js:341`、`client.js:265`
6. 插入来源草稿可能一直排队；composer 恢复可编辑后监听不重跑。`client.js:228`、`client.js:287`
7. `DSH_HOME` 缺失时索引 Home 与宿主默认不一致，换启动目录可能空列表/写错位置。`index.js:121`
8. 恢复保存可能附挂权限尚未初始化的 root；`never` 改 `ask` 会注入提示，违反空队列验收。`index.js:444`、`index.js:547`、`docs/14-design-v3.7.md:19`

### Minor

- 回传只有选区入口，完整回复不能直接插入/回传。`client.js:255`、`client.js:429`
- 保存后再聊，点保存仍返回旧快照并提示已保存。`index.js:400`、`client.js:432`
- 编号只在 sessionStorage；新页面可重复出现「侧边聊天 1」。`client.js:206`、`client.js:606`

## UI 自动化结果

| 流程 | 结果 | 证据 |
|---|---|---|
| 划词气泡：`添加到对话 \| 在侧边聊天中提问`，1px 竖线 | PASS | `probes/artifacts/ui-selection-test-now.png` |
| 划词动作打开草稿，标题 `侧边聊天 1` | PASS | `probes/artifacts/ui-selection-draft-open.png` |
| 草稿显示已引用选区、无上下文文案、placeholder 正确 | PASS | 同上 |
| 空输入点击发送不创建 child | PASS（点击后仍停留草稿） | `ui-empty-send-click.png` |
| 草稿 `+` 新建，标题递增 `侧边聊天 2` | PASS | `ui-plus-new.png` |
| 右侧栏「开始」页存在「侧边聊天」卡片 | PASS | `ui-empty-right-sidebar.png` |
| 空主会话不应有侧聊入口 | **FAIL** | 空会话 composer 仍显示「侧聊」；`ui-new-session.png`，snapshot `e209` |
| child 创建/多轮 | 本轮未稳定走通；点击 Send 受窗口焦点/坐标影响 | 未完成 |
| 插入来源草稿/回传/保存/关闭重开 | 本轮未完整走通；源码审查有对应 blocker/major | 未完成 |

说明：空输入点击发送时 Send 视觉上仍接近启用色，虽然实际未创建 child；按钮禁用态对比度是 minor UX 缺陷。

## 证据

- `probes/artifacts/ui-selection-test-now.png` — 划词气泡
- `probes/artifacts/ui-selection-draft-open.png` — 划词生成草稿
- `probes/artifacts/ui-empty-send-click.png` — 空发送未创建
- `probes/artifacts/ui-plus-new.png` — 加号与编号
- `probes/artifacts/ui-empty-right-sidebar.png` — 右侧栏入口
- `probes/artifacts/ui-new-session.png` — 空会话仍有 composer 入口

## 建议优先级

1. 修复 3 个 blocker（锁/索引、保存重试、坏记录隔离），否则不能宣称闭环。
2. 修复空主会话入口、child 内「侧聊」错误来源、切会话创建落位。
3. 补关闭后重开路径；回传等待持久确认 + 幂等操作 ID；插入草稿恢复监听。
4. UI：空主会话隐藏 composer 入口；禁用发送按钮提高视觉对比；回传动作覆盖完整回复。
5. 重新跑真实 Desktop 全量回归，再做 codex 复核。
