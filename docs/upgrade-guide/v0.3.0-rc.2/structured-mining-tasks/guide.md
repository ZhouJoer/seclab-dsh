---
kind: upgrade-guide
description: "Mining tasks retain structured intake and process state while model tools use Host-owned execution identity."
---

# Mining tasks use structured process state

English | [中文](guide.zh.md)

## Change

New mining tasks retain versioned path-intake data on the engagement and analyzer, queue-item, source-variant and stage data on checks. `analysisDirectory/process/*.md` is now a Host-generated projection of those records. A current binary reads earlier tasks that lack this optional data, but an older binary can reject a task after the current version writes the new fields.

The model-facing tools also stop accepting mutable Host identity fields. `security_command` accepts `action`; `security_execute` accepts `planId`; and `security_plan_mining` derives `sourceDir` from its registered check asset. Cppcheck must use a registered analyzer check and an independent XML plan. Task outcomes use `security_complete`.

## Migration

1. Stop active mining work and back up the project `.dsh/security` directory before upgrading. Upgrade the Host and Web client together. Do not open a newly written mining task with an older binary; restore the pre-upgrade backup if a downgrade is required.
2. Update recorded model calls and integrations to remove `operationId`, `expectedRevision` and mining `sourceDir`. Register process items with `security_mining_process`, pass its check IDs to `security_plan_mining`, and call `security_execute` with only the returned `planId`.
3. Create or resume a mining task, confirm that its canonical source and validation mode are shown, and verify that `security_mining_process` updates the four files under `analysisDirectory/process/`. Do not edit journal records or those projections by hand.
