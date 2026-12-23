---
kind: upgrade-guide
description: "Security mining locks fixed-slot extension plans and persists stage attempts in storage-domain version 3."
---

# Security mining locks extension plans per project

English | [中文](guide.zh.md)

## Change

`CreateMiningProjectRequest` accepts explicit extension activations. Project creation resolves their exact ids, versions, dependencies, validated config, schema identities, authorities, resource limits, and order into a durable `MiningExtensionPlan`. Later registration changes do not alter that plan. A missing locked implementation produces a durable `MINING_EXTENSION_UNAVAILABLE` stage result instead of selecting another version or skipping the stage.

Extensions use the fixed `before-analysis`, `analysis`, `after-analysis`, `before-validation`, `validation`, `after-validation`, `before-review`, `after-review`, and `after-report` slots. `defineMiningExtension` preserves slot-specific input and output types; `registerExtension`, `extensionCatalog`, `runExtensionStage`, `stageRun`, and `stageRuns` provide registration, discovery, execution, and restart-safe reads. Extensions cannot add lifecycle states or replace core finding admission, machine review, human signoff, or report admission.

The `security_mining_v2` storage domain reads released versions 1 and 2 without rewriting their rows and writes version 3 after the first successful mutation. Version 3 adds locked project plans and durable stage-run records. Older writers refuse a medium already stamped version 3.

## Migration

1. Define every extension with a stable branded id and semantic version. Supply config, input, and output schemas; fixed slot; exact dependencies; blocking or advisory mode; retry and recovery policy; declared authorities; timeout; and concurrency limit. Register through `ctx.effect(() => ctx.securityMining.registerExtension(extension))`.
2. Pass every enabled extension and its JSON config in `CreateMiningProjectRequest.extensions`. Do not rely on the currently registered catalog after creation; read `project.extensionPlan` for the exact locked order and versions.
3. Replace direct plugin callbacks with `runExtensionStage`. Use a new stable `operationId` for each attempt and name the prior `stageRun.id` in `retryOf` when the locked retry policy permits it. Read tagged durable state through `stageRun` or `stageRuns`.
4. Handle `MINING_EXTENSION_UNAVAILABLE` as a blocked project dependency. Restore the exact locked version, then submit an explicit retry. Do not substitute a newer version for an existing project.
5. Stop active mining work and back up the storage data and snapshot root before deployment. Upgrade every writer together, confirm version-1 and version-2 rows remain readable, create one project to stamp version 3, and do not restart an older writer against the updated domain.
