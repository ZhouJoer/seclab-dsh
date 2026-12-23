---
kind: upgrade-guide
description: "Security analysis module and task catalogs are registry-derived, and the security_workbench storage domain writes version 2."
---

# Security analysis uses registry-derived catalogs

English | [中文](guide.zh.md)

## Change

`AnalysisModuleId` was a closed string union and the exported `analysisModules` array included Workbench mining. It is now a branded, open identifier parsed by `analysisModuleIdSchema`; `analysisModules` contains only the five active ordinary-analysis modules. `WorkbenchConfiguration` now requires active `modules` and `tasks` descriptor arrays. Plugins can contribute module and task descriptors while Workbench roles, evidence, review and report ownership remain fixed.

The `security_workbench` storage domain reads released version 1 without rewriting it and writes version 2 after the first successful mutation. A version-1 writer refuses a domain already stamped version 2.

## Migration

1. Replace direct construction of `AnalysisModuleId`, `AnalysisTaskId` and `AnalysisStepId` with `analysisModuleIdSchema.parse`, `analysisTaskIdSchema.parse` and `analysisStepIdSchema.parse` at configuration or persisted-input boundaries.
2. Update consumers and fixtures of `WorkbenchConfiguration` to read `modules` and `tasks`. Render active choices from these descriptors instead of a local module or task enum; do not add `mining` to the ordinary-analysis catalog.
3. Register a plugin's module descriptor, provider and task definition through one Cordis effect in dependency order, and dispose them in reverse order. Use the extension rules in the [security-analysis package reference](../../../../packages/experimental/security-analysis/README.md).
4. Deploy the updated Host and client together. Confirm that existing tasks open, `configuration` returns both descriptor arrays, and a plugin task disappears from discovery after its owner unloads. Back up the data root before the upgrade and do not start an older binary against a `security_workbench` domain after the updated Host has mutated it.
