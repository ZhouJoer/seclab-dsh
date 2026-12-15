---
kind: upgrade-guide
description: "Older security workbench Hosts reject journals containing observation notes, judgments or checklist records."
---

# Security workbench checkpoints and versioned judgments

English | [中文](guide.zh.md)

## Change

The Host reads earlier checkpoints. Optional `observations` preserve tool quotes, Session and result sequence, scope and uncertainty. The journal can also store `judgment` records and fields for item progress, acceptance and delegation handoffs. Older Hosts cannot open journals containing these additions, even an empty `observations` list. Clearing notes or withdrawing judgments leaves earlier commits intact.

After `analysisProgressCalls` unreported calls, further collection or delegation requires a progress update. Cancelling a coordinator turn cancels assignments started in that turn and retains committed evidence.

Checklist registration checks the selected project and Session selection for changes. Other projects can advance independently. A `check` that duplicates a registered item is rejected. Calls shared through evidence keep their first explicit item assignment and count once.

The review plugin now uses a [separate task setting](../../../persistence-changes/seclab-history/2026-12-13-task-review-method.md). After upgrading, proactive Advisor no longer starts task reviews automatically. Update the plugin with the Host.

## Migration

1. Stop the Host. Back up all of `$DSH_HOME/security`, including SQLite journals and any separate `security_workbench` store.
2. Upgrade the Host and Client together. Open an existing task and verify its checkpoints. Omit `observations` to keep the current notes or pass `[]` to clear them. Replace a mistaken interpretation for the same quote in the current list. Project history retains replaced and cleared notes. Add judgments and dependencies explicitly for older summaries.
3. At handoff, check `security_scope` for open criteria and review calls since the last summary. A quote records an observation. Acceptance requires supporting evidence. Continue within existing permissions and budgets.
4. For multiple deliverables, register a missing checklist once with `security_command` and `requirements`. Preserve original numbered keys. Use `security_progress` for each item. Continuing without new evidence requires `reassessment` and a changed `next`. A single objective needs no checklist. For long tasks, set `singleObjective` to true once on a checkpoint. This cannot waive numbered deliverables.
5. If submission fails, correct the result using its original `requirement` key. Pass empty `evidenceIds` and `toolCallIds` to reuse accepted evidence. Use `reopen` only to change acceptance because it resets dependent checks.
6. If the task has a reviewer, choose a method in the composer. New tasks and sessions without a selection use `/review-method local`. Choose `/review-method model` to retain independent checks of critical premises and completion, or `/review-method combined` for independent premise review and local final validation. Switching Advisor modes leaves this choice unchanged. Check that local completion retains your qualifications in `limitations` and states that the final result received no model review.
7. To downgrade, stop the Host, keep a separate copy of the newer store and restore the backup. Start the older Host and verify a task and its checkpoints as of the backup date.
