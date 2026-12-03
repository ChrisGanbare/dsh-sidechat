# P0：侧聊“120s 超时 → 会话死刑”根因树与修复方案

- 目标对象：`dsh-btw@0.1.3`（MIT，第三方）与自研 `dsh-sidechat`
- 结论：这是 btw 自己的“单次发送截止 = 整个会话死刑”实现错误，不是 DSH 原生错误；自研必须换架构，不能靠调大常量解决。
- **交付口径**：D1 自研侧聊的 P0 合同；D2 btw 旧入口默认不动，另行授权补丁。本文件不把 btw 未验证分支当成“已修”；D2 的补丁与回归见 `05-review-response.md` §0。

## 1. 证据（源码行号已在本机核对）

`D:\dsh\home\profiles\desktop\node_modules\dsh-btw\lib\index.js`

| 行 | 代码事实 | 后果 |
|---|---|---|
| 58 | `const SEND_TIMEOUT_MS = 120_000;` | 固定 120s，覆盖“快照检索 + 子 agent 整轮” |
| 1341–1349 | `handleSend` 先查 `entry.state !== "open"`，再置 `busy`、建 `AbortController` | 发送入口与“会话是否可继续”绑死 |
| 1355–1360 | `entry.output.abort = error => { entry.state = "failed"; ... entry.agent.cancel(...) }` | 超时把会话状态改成 failed，并取消 agent |
| 1362–1364 | `const timer = setTimeout(() => entry.output.abort(new Error('临时聊天超时（120s），请关闭清理')), SEND_TIMEOUT_MS)` | 计时器覆盖整个 `work`（检索 + followup + whenIdle） |
| 1366–1385 | `work` 内先做 on-demand 检索，再 `entry.agent.followup(...)`，再 `await entry.agent.whenIdle()`，最后才产出 `output` | “整轮完成”是发送 RPC 的返回值 |
| 1387–1398 | 只有 `work` 成功且未 abort 才 `return result`；否则 `err("发送失败：...")` | 失败时本轮内容不发布 |
| 1390–1396 | 注释明确“Publish atomically only after a completed turn AND successful send” | 本轮输出发布被绑定到“整轮完成 + 发送成功”；失败/取消时本轮输出不发布。底层是否已有部分 Session 事件写入、取消/close/清理是否另有删除路径，需审计 writer 与清理入口，不能直接推断“全部内容都没落盘” |
| 1344 | 后续任何 `handleSend` 因 `state !== "open"` 被拒 | 一旦超时，会话永久不可发送，只剩“关闭清理” |
| 1400–1407 | finally 只清 timer/busy，不恢复 `state` | 没有恢复路径 |
| 1036–1205 | 新版“原生临时聊天”用 `agents.create` + workspace + `attachSession`，另一套实现 | 说明 btw 作者已意识到原生会话更稳；但旧发送层仍是问题源 |

## 2. 根因树

```
现象：超时后“临时聊天超时（120s），请关闭清理”，会话不可再发送
├─ 直接原因 A：发送 RPC 把“整轮完成”当作返回值
│  └─ A1: handleSend 内 await agent.whenIdle()（1362–1385）
│  └─ A2: 唯一一次发送只有一个 AbortController + 一个 timer（1350, 1364）
├─ 直接原因 B：超时处理器执行“会话级”破坏
│  └─ B1: entry.state = "failed"（1356）
│  └─ B2: agent.cancel(...)（1359）
│  └─ B3: 后续 handleSend 只接受 state==="open"（1344）
├─ 直接原因 C：输出发布条件绑定“整轮完成 + 发送成功”
│  └─ C1: work 内先拼 output，失败不写（1378–1385）
│  └─ C2: catch 只返回错误文本（1397–1398）
│  └─ C3: finally 不补写、不落盘（1400–1407）
├─ 设计层原因 D：把“传输等待”与“agent 轮次生命周期”混为一谈
│  └─ D1: 没有区分首字节/空闲/总时长
│  └─ D2: 没有把“内容持久化”与“RPC 成功”解耦
│  └─ D3: 没有恢复入口（继续/重连/重发/取消）
└─ 环境放大因素 E：模型/工具轮次可能跑几分钟；on-demand 检索又叠在前
   └─ E1: 固定 120s 对多工具、长回答、慢模型必然误杀
   └─ E2: 失败后用户只能关闭，草稿/上下文/本轮内容一起丢
```

## 3. 四类失败必须分开

| 类别 | 触发 | 宿主证据 | UI | 恢复 | 数据 |
|---|---|---|---|---|---|
| 传输空闲超时 | RPC/流等待超过阈值，但 agent 还在跑 | 无 `turn/end`；`agent.status==='running'` 或事件仍可能到达 | 黄色横幅：“本轮等待超时，agent 可能仍在后台运行” | 继续等待 / 重连查看 / 重发 / 取消本轮 | 转录、草稿、队列保留 |
| 模型请求错误 | provider 4xx/5xx、网络、限流 | `turn/end reason=error`（`LlmFailure`） | 红色错误卡片，显示 provider/错误码/是否可重试 | “重试本轮”（原生 continuation） | 已完成事件保留 |
| 用户主动取消 | 用户点“取消本轮” | `turn/end reason=aborted{reason:{kind:'user'}}` | 灰色“已取消” | 队列保留（`keepInbox:true`）；可继续 | 转录保留 |
| 进程退出/崩溃 | Electron 退出、崩溃、被杀 | 重启后最后 `turn/start` 无 `turn/end`；resume 补 `interrupted` | 橙色“已中断（进程退出）” | 继续这一轮 / 重新发送这条 / 只读查看 | 日志完整；未完成工具结果未知 |

**禁止**：把四类合并成“发送失败”；禁止任何“请关闭清理”式销毁性文案；禁止超时自动 `cancel` agent。

## 4. 修复方案（分层）

### 4.1 架构层（自研的根本修法）

1. **发送不再等待整轮**：侧聊 Composer 走宿主 `session.prompt`（Host 控制器）。“受理即返回、轮次后台执行、Client 通过原生 follow 看流”是目标语义，M1 用真实事件验证；follow 流断线/重连要单独测。
2. **不把输出缓冲到“整轮完成”才发布**：UI 直接读 Session 事件/流，插件不维护第二份“待发布输出”。这是目标与待测断言：已显示的流帧、已追加的 Session 事件、异常退出后可重读的记录要分别取证；原生 follow 流仍可能断开。
3. **没有会话级 failed 状态**：插件索引只有 `open/archived/promoted/lost`；Session 是否可发送由宿主 Session 状态决定，不由传输计时器决定。
4. **超时只作用于传输**：RPC open/resume/deliver 有 30s 超时与幂等重试；UI 的 120s 只是“慢轮次提示”，不取消。
5. **恢复以日志为真源**：重启扫码索引 → 校验日志 → `agents.resume` → 未闭合 turn 显示“中断” → 继续/重发。
6. **取消语义单一**：用户取消 = `agent.cancel({kind:'user'}, {keepInbox:true})`；插件其他地方绝不调用 cancel。

### 4.2 Host 层

- `createAside`：`agents.create` 成功才把索引置 `open`；失败保留 `creating` 记录供诊断，不删任何已产生的日志。
- `resumeAside`：`agents.resume`；失败区分 `writer-held` / `not-found` / `corrupt`，返回可读错误与“只读查看”建议。
- `deliverToMain`：只做 `followup`/`steer`/`inbox.remove`，不阻塞等待整轮。
- `request-error` 监听：v1 **不覆盖**宿主 `dsh-llm-retry` 的默认预算，只记录失败分类供 UI；若未来要加额外重试，必须有次数上限与退避，且不得无限重试。
- `turn-stopping`：不需要为了实现 P0 而强行保持轮次；只用于“继续这一轮”的显式注入场景（P1）。
- 关闭/卸载：正在跑的 handle 使用 `cancel({kind:'hook',reason:'plugin unload'})` 后 `dispose`；日志保留；不删侧聊记录。

### 4.3 Client 层

- 目录可见性适配：按 `01-design.md` §3.1.1 的 A 方案，只把侧聊 id 从 `sessions.list.ids` 移除、保留 `byId`；失败必须显式告知用户，不静默把侧聊落在「未分组」。
- 工具栏状态机：`idle/running/slow/error/cancelled/interrupted`；可恢复状态可回到 idle；`lost`/`writer-held`/`corrupt` 有明确只读/阻塞条件。
- 慢轮次横幅四按钮：
  - **继续等待**：清计时器，重新订阅/等待；不发送。
  - **重连查看**：重新 retain/刷新 history（用于浏览器断线、后台切回）。
  - **重发**：把最后一条用户消息以新 id 重发（明确提示可能重复副作用）；仅在没有活跃 turn 时可用。
  - **取消本轮**：`cancel({kind:'user'}, {keepInbox:true})`。
- 中断横幅两按钮：**继续这一轮**（注入 recall + followup“继续”）/ **重新发送这条**（重发最后用户消息）。
- 错误卡片：显示 `LlmFailure` 的 provider/code/message；提供“重试本轮”（走原生 continuation / 空 prompt），不伪造成功。
- 所有操作按钮有 `aria-label`、键盘可达、失败有 toast/错误卡片；不使用 `window.confirm`。

### 4.4 btw 层（只作为共存期兜底，不改交付物）

- 不主动修改 btw。若用户要求立即止血：
  1. 备份 `lib/index.js` + SHA-256；
  2. 只把 `SEND_TIMEOUT_MS` 调到合理值或移除该 timer（仍保留 abort 语义？不，超时不应 abort；最小补丁是把 timer 回调改为“记录慢轮次”而不是 abort）；
  3. 明确告知：这不修复“失败不落盘”“重启不可恢复”；
  4. 卸载自研前恢复备份并核对哈希。
- 该补丁不进入自研仓库，不作为验收证据。

## 5. 对照第 2 节 6 条硬指标

| # | 硬指标 | 自研如何满足 | 验收方式 |
|---|---|---|---|
| 1 | 超时/断线只终止传输等待，不改会话可用性 | 无整轮 RPC；超时只改 UI；无 failed 会话状态 | 注入 180s 假轮次，超时后继续发送成功 |
| 2 | 四类失败分开 | §3 表 + 事件映射 | 四种场景各跑一次，断言 UI 文案/状态不同 |
| 3 | 超时后保留转录/草稿 + 横幅 + 四个动作 + 后台完成补进 | 日志/宿主草稿；横幅；原生 follow 补事件 | 慢轮次测试：横幅出现、agent 完成、结果出现在转录 |
| 4 | 重启/崩溃恢复；“继续这一轮/重发”；草稿/队列/附件引用不丢 | 日志 + 索引 + resume + interrupted closer；宿主草稿/inbox；附件明确限制 | 杀进程测试：重启后中断横幅、继续/重发成功；草稿/队列断言 |
| 5 | 反向检查主会话不丢输入/排队/附件/工具结果标注 | 不改主会话发送路径；依赖宿主 durable inbox/草稿/中断文案；附件限制诚实提示 | 主会话慢轮次 + 重启；检查 inbox、草稿、interrupted 文案 |
| 6 | 可自动化回归：慢轮次 > 阈值、进程中途退出 | host-check + 状态机单测 + 真实 Cordis + 进程重启脚本 | `node --test` 全绿 + host-check `ok:true` + 重启脚本退出码 0 |

## 6. 反向检查现有主会话的结论

- **输入文本**：宿主按 Session 持久化草稿；关闭/重启后文本可恢复（M1 用真实 UI 复核）。
- **排队消息**：durable inbox（`agent/inbox/*` 事件）；重启后由 Session 日志恢复；`cancel(cause,{keepInbox:true})` 保留。
- **附件**：浏览器持有的 `File` 对象不持久化（`ui-conversation` README 明确）；重启后需重新添加。这是宿主限制，不是本插件引入；侧聊恢复横幅会明确提示。
- **工具结果标注**：宿主已有 `message.failure.interrupted`（“DSH 进程在本轮完成前退出…未完成的工具调用结果未知”）；我们的“继续这一轮”会再次提示“工具结果可能未知”，不假装知道。
- **空闲超时**：宿主没有“空闲超时杀会话”的机制；我们也不会新增。

## 7. 回归测试设计（详见 `04-acceptance-plan.md`）

1. **纯状态机单测**：把事件流（turn/start、assistant、tool、turn/end、resume interrupted）喂给 reducer；断言状态转换、横幅按钮集合、无会话销毁。
2. **真实 Cordis host-check**：加载真实 `dsh-session-persistence-jsonl`、`dsh-agent-loop`、本插件 Host；用一个可控的 stub LLM adapter 制造“慢轮次 180s”和“中途进程退出（dispose 后重开）”；断言：
   - 慢轮次期间 `agents.get(id).status==='running'`，会话仍可 `followup`；
   - 进程重开后日志最后 turn 被 `interrupted` closer 闭合，`resume` 成功，再 `followup` 成功，历史条数只增不减；
   - 不存在任何删除 Session 的调用。
3. **进程级重启脚本**：子进程 A 创建侧聊并启动慢轮次，父进程在 N ms 后强杀；子进程 B 重新加载同一 `DSH_HOME`，断言恢复。
4. **UI e2e**：Chromium 连接真实 Desktop；划词、菜单、侧栏、回传、慢轮次横幅、重启恢复；截图 + DOM 断言。
5. **卸载恢复**：停用插件后原生引用按钮恢复；侧聊 tab 关闭；主会话无残留发送逻辑。

## 8. 边界与诚实声明

- 本方案不承诺“恢复浏览器 File 附件对象”——宿主不持久化它们；只承诺提示与文本/引用不丢。
- 本方案不承诺“续跑中断轮次的工具调用”——工具结果可能未知；只提供“继续/重发”两种明确语义。
- 本方案不修改 DSH 安装目录；所有改动在 `D:\Tools\dsh-sidechat` bundle 与 profile patch 层。
- 本方案不自动删除任何会话；硬删除是 M3 的显式危险操作，需用户二次确认。
- 若宿主未来升级改变了 Session/Conversation 契约，插件 fail-closed，不破坏原生功能；届时按 `upgrading.md` 适配。
