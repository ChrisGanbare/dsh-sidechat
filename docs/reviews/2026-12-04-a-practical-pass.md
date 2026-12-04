# Codex review: A-practical PASS

Date: 2026-12-04 (Asia/Shanghai)
Scope: [docs/RELIABILITY.md](../RELIABILITY.md)
Code commit: `085b96b269e53f14bdd9ac22a7eb537558688165` (branch `fix/blockers`)

## Result

Codex returned **PASS** on the final targeted review of the A-practical contract.

This is not a claim that arbitrary OS/filesystem hangs are impossible; those are explicit non-guarantees in `docs/RELIABILITY.md`.

## Evidence

- `pnpm test`: 9/9 PASS
  - reserved create is not auto-started, then user create succeeds
  - activating unknown does not auto-create or adopt without first prompt
  - promote with unknown root does not create a second root
  - duplicate offline delivery returns unknown without followup
  - promote does not attach to a different Workspace without explicit choice
  - first user message must exactly match the prompt, including whitespace
  - first delivery while source is offline returns unknown, not RPC error
  - invalid records do not block list
  - a hanging startup read does not block list
- Final codex review covered the last three blockers:
  - reserved rollback preserves the original `promotingWorkspaceId`;
  - explicit Workspace is re-read from the registry and membership is rechecked after policy;
  - lock name/index path fail closed if `mkdir`/`realpath` fails.

## Operational limits accepted with this PASS

- OS `mkdir`/`rename` or a host query can hang; the old Host keeps the lock rather than risking stale writes. A replacement may be unavailable until the old Host exits.
- DSH 0.2.2-rc.5 exposes no durable backhaul receipt; delivery is reported as `unknown`.
- The review is scoped to this contract, not to the old v0.1.0 blockers report.

## Next gate

Real Desktop UI regression and release actions (main merge, tag, market PR) require the user's explicit approval; the plugin has not been reloaded/restarted for this pass.
