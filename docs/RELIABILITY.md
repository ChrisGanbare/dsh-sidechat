# Sidechat reliability contract (A-practical)

This document defines what `dsh-sidechat` guarantees on Windows Desktop DSH 0.2.2-rc.5, and what it deliberately does **not** guarantee. It is the acceptance scope for review and release.

## Product rule

When an external action (child creation, root creation, workspace attachment) has been started but its outcome is unknown, the plugin stops and asks the user. It does not automatically create another child, create another root, or delete a draft.

"Reserved" (`phase=reserved`) means the host has not been called yet, so the operation can be safely retried or discarded. "Started" (`phase=activating` / `phase=creating-root`) means the host call may have happened; only a user action may check it again.

## Guarantees

1. **No automatic duplicate child/root after an unknown state.** Startup reconciliation is read-only for external actions; it only adopts a child when the recorded activation message ID (`activationMessageId`, else legacy `messageId`) is present in the child transcript. If no message ID exists, it may use a user message consisting of exactly one text block equal to the recorded full prompt — **except while `phase=activating`, where no prompt fallback is allowed**. Memory/system messages injected before the activation prompt do not prevent adoption, but a later identical text cannot replace the activation message check. Legacy v0.1.0 records that have a `messageId` remain savable without a stored prompt. Otherwise the record stays `needsUser`.
2. **No automatic Workspace creation or fallback attach.** If no Workspace proves the root, the plugin reports the situation; it does not attach to a different Workspace or create one.
3. **Drafts are never deleted automatically.** Creating a child marks the draft as created; the user chooses “打开侧聊” or “关闭草稿”. On open failure the draft remains.
4. **Delivery never claims durable success.** Because DSH exposes no durable receipt for a follow-up, every delivery returns `unknown` (including duplicates). The UI says the status is unknown; it does not claim “sent”.
5. **A single bad record does not block list/health.** Startup reconciliation runs concurrently; `list` and `health` wait only for the index load, not for reconciliation. Each sidechat has its own operation queue.
6. **All index mutations go through one commit queue.** A commit writes a temporary file atomically, then replaces the in-memory snapshot. A failed write leaves the previous memory and disk state unchanged.
7. **Closing never releases the lock to a live writer.** After the Host begins closing, commits are rejected and the current temporary write is aborted. The lock is released only after the write queue, reconciliation tasks, and active operations have settled. If a host query or filesystem operation hangs, the old Host keeps the lock and the replacement waits/fails; the plugin chooses safety (no stale overwrite, no second child) over availability.

## Explicit non-guarantees (accepted limits)

These are **not** claimed and are outside the review scope:

- **Operating-system or host-query hang.** If `mkdir`, `rename`, or a host query blocks indefinitely, the old Host keeps the index lock. A replacement Host may time out waiting for the lock; service availability is sacrificed to prevent a stale writer from overwriting the new index or creating a second child/root. This is the accepted trade-off of the A-practical contract.
- **A `rename` already issued before closing.** Windows cannot cancel an in-flight rename from JavaScript. If it commits before the process releases the lock, it contains the last committed snapshot; it cannot introduce a second root or child by itself.
- **Durable delivery receipt.** DSH does not provide one. The plugin therefore reports every delivery as `unknown` and never `accepted`/`queued`.
- **Host session query hang.** A user-triggered check for that one sidechat can remain pending; other sidechats continue on their own queues. Shutdown refuses new commits and does **not** release the lock while a query or write is still unsettled.
- **Automatic recovery of an old record without a full prompt/question.** It is surfaced for the user; it is not adopted.
- **Workspace directory race.** The Host validates `stat(path)` immediately before creating a root, but the directory can disappear between that check and DSH persisting the root. DSH may then create a root that cannot be attached; the plugin does not make a second root. The user must choose a Workspace whose path matches the root `cwd`, or create a new sidechat.
- **Pending draft insertion is explicit.** If the main composer rejects an insertion (for example while a command block is present), the text stays pending; the plugin does not periodically retry, so it cannot steal focus from a sidechat or search box. The user must trigger the insertion again.

## Fault-injection tests

`tests/fault-injection.mjs` exercises the following without a running DSH:

| Test | A rule |
|---|---|
| reserved create is not auto-started, then user create succeeds | reserved is safe; no duplicate |
| activating unknown does not auto-create or adopt without first prompt | unknown → user only |
| promote with unknown root does not create a second root | no duplicate root |
| duplicate offline delivery returns unknown without followup | no duplicate/false success |
| first delivery while source is offline returns unknown, not RPC error | offline is unknown, not failure |
| promote does not attach to a different Workspace without evidence | no Workspace switching |
| default save reuses the recorded original Workspace after attach failure | retry completes original attach |
| invalid Workspace directory is rejected before creating a root | no orphan root from a stale path |
| first user message must exactly match the prompt, including whitespace | no false adoption |
| prompt is found after memory/system user messages | injected context does not block adoption |
| activation message ID takes precedence over a later identical message | no spoofed adoption |
| activating without activation ID does not fall back to a later identical prompt | no fallback in the started window |
| legacy child without prompt can be saved by activation message ID | v0.1.0 upgrade works |
| invalid records do not block list | single bad record isolation |
| a hanging startup read does not block list | list/health isolation |

Run:

```powershell
pnpm test
```

Expected: fifteen `PASS` lines and exit code 0. The test harness creates its own temporary DSH home; a read-only review sandbox cannot execute it, so the recorded run is the execution evidence.

## Review scope

A passing review means:

- The guarantees above hold in code and in the fault-injection tests.
- The explicit non-guarantees are documented and not treated as bugs.
- No new product behavior is invented during review.

A review that requires proving OS filesystem operations cannot hang is out of scope for this architecture and should be treated as a request for a different design, not a defect in this implementation.
