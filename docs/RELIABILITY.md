# Sidechat reliability contract

This document defines what `dsh-sidechat` guarantees on Windows Desktop DSH 0.2.2-rc.5, and what it deliberately does **not** guarantee. It is the acceptance scope for review and release.

## Product rule

When an external action (child creation, root creation, workspace attachment) has been started but its outcome is unknown, the plugin stops and asks the user. It does not automatically create another child, create another root, or delete a draft.

`phase=reserved` means the operation has yet to call the host. A saved-session reservation keeps its confirmed workspace, snapshot boundary, and root ID on retry. During `phase=activating`, `phase=creating-root`, or `phase=attaching`, the host may already have acted. The user can check the recorded result.

## Guarantees

1. **No automatic duplicate child or independent session after an unknown outcome.** Startup reconciliation checks the recorded activation message ID against the original child transcript. When the activation receipt is missing, it verifies the native child header, descriptor, parent catalog and first persisted admission together. A later identical user message cannot replace that first admission. Legacy records with a message ID remain savable without a stored prompt. Insufficient evidence leaves the record pending.
2. **Workspace confirmation freezes the target.** The user confirms an existing, available Workspace. An interrupted save can continue attaching the same root to the recorded Workspace.
3. **Submitted draft text survives an unknown outcome.** When creation succeeds and the draft tab is visible, the same tab opens the child. If opening or reconciliation fails, the draft text remains available. An empty draft can be discarded when closed.
4. **Explicit delivery uses one operation ID and the original target.** The source accepts a queued follow-up, and the matching user message in its transcript establishes receipt. A known pre-dispatch failure can be retried. A started operation with uncertain delivery is checked without submitting it again.
5. **A single bad record does not block list/health.** Startup reconciliation runs concurrently; `list` and `health` wait only for the index load, not for reconciliation. Each sidechat has its own operation queue.
6. **All index mutations go through one commit queue.** A commit writes a temporary file atomically, then replaces the in-memory snapshot. A failed write leaves the previous memory and disk state unchanged.
7. **Closing never releases the lock to a live writer.** After the Host begins closing, commits are rejected and the current temporary write is aborted. The lock is released only after the write queue, reconciliation tasks, and active operations have settled. If a host query or filesystem operation hangs, the old Host keeps the lock and the replacement waits/fails; the plugin chooses safety (no stale overwrite, no second child) over availability.
8. **Saved history is bounded by the confirmed completed turns.** The saved root starts with an independent snapshot of the selected turns. Live and pending inputs stay with the original sidechat. Later sidechat turns leave the saved prefix intact.
9. **Stop preserves the queue for the observed native turn.** A repeated stop with an old turn sequence cannot stop its successor. Confirmed end fences native and plugin submissions, requests a stop, clears the sidechat inbox and checks the host terminal state and archive entry before reporting read-only.
10. **Archive retains the same child session.** Explicit restore reuses its ID. An archived or unavailable source blocks writes to the child. Previously confirmed delivery and independent saved snapshots retain their own scope. Version 0.2.0 has no permanent-delete operation.

## Explicit non-guarantees (accepted limits)

These are **not** claimed and are outside the review scope:

- **Operating-system or host-query hang.** If `mkdir`, `rename`, or a host query blocks indefinitely, the old Host keeps the index lock. A replacement Host may time out waiting for the lock to keep a stale writer from overwriting the index or duplicating a child or saved session.
- **A `rename` already issued before closing.** Windows cannot cancel an in-flight rename from JavaScript. If it commits before the process releases the lock, it contains the last committed snapshot; it cannot introduce a second root or child by itself.
- **Queue acceptance and transcript receipt.** Queue admission is acknowledged separately. Receipt requires the matching user message, and model completion remains a separate event.
- **Host session query hang.** A user-triggered check for that one sidechat can remain pending; other sidechats continue on their own queues. Shutdown refuses new commits and does **not** release the lock while a query or write is still unsettled.
- **Automatic recovery of an old record without a full prompt/question.** It is surfaced for the user; it is not adopted.
- **Workspace directory race.** The directory can disappear after validation and before attachment. Restore the recorded Workspace to resume the attachment of the original root.
- **Pending draft insertion is explicit.** If the main composer rejects an insertion (for example while a command block is present), the text stays pending; the plugin does not periodically retry, so it cannot steal focus from a sidechat or search box. The user must trigger the insertion again.

## Fault-injection tests

`tests/fault-injection.mjs` exercises the following without a running DSH:

| Test | Guarantee |
|---|---|
| reserved create is not auto-started, then user create succeeds | reserved is safe; no duplicate |
| activating unknown does not auto-create or adopt without first prompt | unknown → user only |
| promote with unknown root does not create a second root | no duplicate root |
| source offline followed by explicit retry | a known pre-dispatch failure can submit once on retry |
| lost response and status-only reconciliation | no duplicate dispatch and receipt requires matching transcript evidence |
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
| stop targets the original native turn and leaves queued follow-ups | stale stop cannot interrupt its successor |
| end rejects concurrent writes, verifies native terminal state and archive, and allows same-ID restore | no false success on timeout or missing receipts |

Run:

```powershell
pnpm test
```

A successful run prints each passing case and exits with code 0. The test harness creates a temporary DSH home.

## Reconcile confirmed cascade deletion

A compatible deletion plugin can publish the Host-local event `sidechat/cascade-delete-confirmed` with `{ version: 1, rootSessionId, removedSessionIds }`. Publish only after checking each native log removal in the same operation. Preview output, the planned lineage, disposal events, and the absence of a session from a list do not prove deletion.

The sidechat Host requires both IDs of the same settled sidechat in one receipt and checks archive state, live objects, durable session storage and the native query result. If a deleted log still has a resident object, the exact receipt remains in the sidechat index so the next Host can check it again. Any retained session or unknown result retains the row. Reconciliation only changes the sidechat index. Independently saved sessions, their content, and Workspace memberships remain available. Older entries without a receipt are retained.

## Review scope

A passing review means:

- The guarantees above hold in code and in the fault-injection tests.
- The explicit non-guarantees are documented and not treated as bugs.
- No new product behavior is invented during review.

A review that requires proving OS filesystem operations cannot hang is out of scope for this architecture and should be treated as a request for a different design, not a defect in this implementation.
