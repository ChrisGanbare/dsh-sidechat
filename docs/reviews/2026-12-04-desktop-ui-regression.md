# Desktop UI regression — 2026-12-04

Environment: Windows Desktop DSH `0.2.2-rc.5`, profile `desktop`, profile link `@local/dsh-sidechat` → `D:\Tools\dsh-sidechat`.
Code loaded: `085b96b` Host/Client, then a renderer reload for the composer-entry follow-up.

## Verified in the real Desktop window

1. **Right sidebar entry** — the 开始 page shows 侧边聊天; clicking it opens a draft tab `侧边聊天 3`.
2. **Draft state** — placeholder `基于左侧主会话提问`; empty send is disabled.
3. **Create + child** — sent `请只回复 OK`; after creation the draft stayed open with `打开侧聊` and `关闭草稿`, and did **not** auto-close.
4. **Open child** — clicking `打开侧聊` opened the real child conversation; it answered `OK` with the official Conversation view and child toolbar (`侧聊`, `收起`, `保存到来源`).
5. **Child selection bubble** — selecting the child user message showed `添加到对话 | 插入主会话草稿 | 回传主会话`.
6. **Composer direct entry** — after the follow-up, the main composer shows `侧聊`; clicking it opens a new draft tab `侧边聊天 4` with the same placeholder and disabled empty send.

## Defect found and fixed during this pass

`OpenButton` in `client.js` returned `null`, so the composer direct entry was invisible. It now renders a visible `侧聊` button while keeping the pending-draft bridge effect.

## Not covered by this pass

- Main-session selection bubble (the visible text was inside a tool/status block and did not trigger it; the child selection bubble did work).
- Clicking `回传主会话` / `插入主会话草稿` (would inject a message into the running main session).
- `保存到来源` and error/retry states.
- A full app restart after the final composer-entry change; only a renderer reload was used.

These remain for the next UI gate; they are not claimed as verified here.

## Shutdown observation

The graceful close request removed the window but the DSH process stayed alive >20s, so a forced stop was required to restart. This matches the documented A-practical limitation: if a host query/write does not settle, the old Host keeps the lock rather than releasing it to a possible second writer.
