---
kind: upgrade-guide
description: "The analysisProgressCalls interval stops requiring periodic saves after the coordinator declares a single objective."
---

# Progress saves for single objectives

English | [中文](guide.zh.md)

## Change

The workbench previously required a progress save after every `analysisProgressCalls` unreported calls, including on single-objective tasks. Once a checkpoint records `singleObjective: true`, the interval stops interrupting that task. A checklist takes precedence over an earlier declaration. Scope, approval and budget checks still apply.

## Migration

1. Keep `analysisProgressCalls` in `cordis.yml` for scope declaration and checklist updates. For a single objective, save a checkpoint when the evidence or next step changes. Existing checkpoints remain readable.
2. If an integration counted reminders, use committed checkpoint receipts to track saves. Confirm that a single objective can cross the interval without another save and that pending checklist items still require progress.
