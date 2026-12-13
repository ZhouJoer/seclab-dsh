---
kind: upgrade-guide
description: "Upgrade the security workbench before storing observation notes or versioned judgments. Earlier readers reject the new records."
---

# Security workbench checkpoints and versioned judgments

English | [中文](guide.zh.md)

## Change

A checkpoint can include an optional `observations` list. Each note preserves a quoted tool result, its Session and result sequence, and the author's description of the scope and remaining uncertainty. The current Host reads earlier checkpoints with this field absent. Once a commit contains the field, older Hosts reject the journal during startup. This applies even to an empty list. Clearing notes in a later commit keeps the original commit in the journal.

The first saved interpretation adds a `judgment` record to the workbench journal. Hosts without this record type cannot open the journal even after all judgments are withdrawn. Existing checkpoints remain readable. Create judgments and dependencies explicitly for older summaries.

Item progress, acceptance and delegation handoffs add optional fields to the journal. After `analysisProgressCalls` unreported invocations, further collection or delegation requires a progress update. Older Hosts cannot open journals containing these fields. Cancelling a coordinator turn now cancels security assignments started in that turn and retains committed evidence.

## Migration

1. Stop the Host before upgrading and back up the complete `$DSH_HOME/security` directory, including any SQLite journal files. If your profile stores the `security_workbench` domain elsewhere, include that store in the stopped backup.
2. Upgrade the Host and Client together and open an existing task to verify its checkpoints are readable. Existing callers may omit `observations` to keep the current direction’s notes or send `[]` to clear the current list. Project history reconstructs earlier notes from existing commits, including notes that were subsequently replaced or cleared.
3. At a direction review or handoff, read the saved summary and any open check's criterion with `security_scope`. A saved note preserves what the tool returned. Finishing the check requires supporting evidence. Work may continue within the existing budget and permissions while the criterion remains open. At handoff, reconcile any calls after the summary. Correct a mistaken interpretation by replacing the note for the same excerpt in the current list. Earlier commits remain available.
4. For existing multi-part tasks, check `security_scope` for a checklist. Register missing deliverables with `requirements`, record item progress and acceptance with `security_progress`, and use the corresponding `requirement` keys in final results. When the task selects numbered items in a referenced document, use the keys from the original text. A single-objective declaration cannot dismiss those items. For long tasks with one deliverable, set `singleObjective` to true once on a checkpoint. When continuing an item without new evidence, include `reassessment` and change `next`.
5. To return to an older Host after writing any new field or record, stop the Host and keep a separate copy of the newer store. Restore the pre-upgrade backup before starting the older Host. Verify that an existing task and its checkpoints open as of the backup date.
