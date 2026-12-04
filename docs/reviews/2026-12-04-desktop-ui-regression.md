# Desktop UI regression — 2026-12-04

Environment: Windows Desktop DSH `0.2.2-rc.5`, profile `desktop`, profile link `@local/dsh-sidechat` → `D:\Tools\dsh-sidechat`.
Code loaded: `085b96b` Host/Client, renderer reload for the composer-entry follow-up (`b5f6876`), then a full app restart for the prompt-verification Host fix.

## Verified in the real Desktop window

1. **Right sidebar entry** — the 开始 page shows 侧边聊天; clicking it opens a draft tab `侧边聊天 3`.
2. **Draft state** — placeholder `基于左侧主会话提问`; empty send is disabled.
3. **Create + child** — sent `请只回复 OK`; after creation the draft stayed open with `打开侧聊` and `关闭草稿`, and did **not** auto-close.
4. **Open child** — clicking `打开侧聊` opened the real child conversation; it answered `OK` with the official Conversation view and child toolbar (`侧聊`, `收起`, `保存到来源`).
5. **Child selection bubble** — selecting the child user message showed `添加到对话 | 插入主会话草稿 | 回传主会话`.
6. **Composer direct entry** — after the follow-up, the main composer shows `侧聊`; clicking it opens a new draft tab `侧边聊天 4` with the same placeholder and disabled empty send.
7. **Save to source** — after the prompt-verification fix and full restart, `保存到来源` returned `已保存为独立会话: 2870aab9-9522-4720-9461-50807e8c9d3f`.
8. **Main-session selection** — in a clean session `主会话划词测试`, selecting the assistant reply showed `添加到对话 | 在侧边聊天中提问`; clicking `在侧边聊天中提问` opened a selection draft with `已引用选区` and the selected text as quote.
9. **Backhaul** — in a child created from that selection draft, selecting the `回传成功` reply and clicking `回传主会话` wrote a `deliveries` entry with `status: "unknown"` and the correct target session; the source session then showed `收到执行请求` and started processing. The browser alert text was not observed in the accessibility tree, so the Host record and source receipt are the evidence.

## Defects found and fixed during this pass

1. `OpenButton` in `client.js` returned `null`, so the composer direct entry was invisible. It now renders a visible `侧聊` button while keeping the pending-draft bridge effect.
2. The first save attempt failed with `首问未确认，不能创建保存 root`. Real child sessions inject memory/system messages **before** the activation prompt, so checking only the first `user/message` was wrong. `firstQuestionPresent` now looks for exactly one text block equal to the full recorded prompt among user messages. A regression test covers memory/system messages before the prompt; `pnpm test` is 10/10.

## Not covered by this pass

- Native alert text after backhaul (the delivery itself is verified through the index and source receipt).
- `插入主会话草稿`.
- Error/retry states beyond the first-question failure observed above.
- Clicking the child composer `侧聊` after the parent-source fix, and the new Workspace selector; these are code-reviewed and covered by tests where possible, but not re-clicked in the real window.

These remain for a later UI gate; they are not claimed as verified here.

## Shutdown observation

The graceful close request removed the window but the DSH process stayed alive >20s, so a forced stop was required to restart. The relaunch after the second close came from `explorer.exe` (PID 9980), not from this agent. This matches the documented A-practical limitation: if a host query/write does not settle, the old Host keeps the lock rather than releasing it to a possible second writer.
