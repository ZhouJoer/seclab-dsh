---
kind: upgrade-guide
description: "Security mining uses intent-level lifecycle methods and durable validation, review, and report records in storage-domain version 2."
---

# Security mining persists the complete review lifecycle

English | [中文](guide.zh.md)

## Change

`ctx.securityMining.transitionProject` and direct `reviewFinding` submissions are removed. The service now exposes one typed method for each fixed lifecycle intent, generates report and machine-work identities, and validates same-project durable records before advancing. Analyzer, dynamic-validation, review-batch, review-run, and report records share the service lifetime; restart marks running records interrupted, and continuation requires an explicit project resume or run retry.

`runDynamicValidation` now returns `MiningDynamicValidationRun`, and `reviewFindings` returns `MiningReviewBatch`. Reports become durable at `completeValidation` and retain one id while machine review and human signoff update their content digest, exact finding membership, and generation basis. Markdown rendering is a pure projection of that record.

The `security_mining_v2` storage domain reads released version 1 without rewriting existing rows and writes version 2 after the first successful mutation. A version-1 writer refuses a domain already stamped version 2.

## Migration

1. Replace generic transitions with `startAcquisition`, `completeAcquisition`, `completeAnalysis`, `completeValidation`, `completeMachineReview`, `completeSignoff`, `failProject`, `cancelProject`, and `resumeProject`. Remove caller-created `reportId` and `reviewId`; pass the durable batch id returned by `reviewFindings` to `completeMachineReview`, and pass only the authenticated actor id to `completeSignoff`.
2. Replace direct `reviewFinding` calls with a `MiningReviewWorkerAdapter` registered through a Cordis effect and invoke `reviewFindings`. Read restart-safe status through `reviewBatch`, `reviewBatches`, `reviewRun`, and `reviewRuns`. Retry an interrupted or partially applied batch with the same operation id; a different batch remains blocked until that retry settles.
3. Add `operationId` and `projectId` to `runDynamicValidation`, remove `snapshotId`, and inspect the returned run's tagged `state`. Submit evidence only from a completed same-project run. Retry a failed, cancelled, or interrupted run with a new operation and its id in `retryOf`.
4. Add `projectId` to `runAnalyzer`; use `retryOf` for a new attempt after a failed, cancelled, or interrupted run. The bound snapshot must belong to that project.
5. Treat `report(projectId)` as a durable read that is unavailable before `completeValidation`. Persist references by the returned service-generated report id, and use `reportById` when the project id is not the lookup key.
6. Stop active mining work and back up the storage data and snapshot root before deployment. Upgrade every writer together. Confirm that released version-1 projects remain readable, create or advance one project to stamp version 2, and do not start an older writer against the updated domain.
