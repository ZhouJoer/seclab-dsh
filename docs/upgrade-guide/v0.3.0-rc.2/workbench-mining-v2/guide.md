---
kind: upgrade-guide
description: "Executable Workbench mining and its creation Remote are replaced by Mining v2 while historical tasks become read-only."
---

# Move Workbench mining integrations to Mining v2

English | [中文](guide.zh.md)

## Change

`@deepseek-ai/dsh-experimental-security-analysis/mining` no longer registers the executable `MiningProvider`; its published entry point and the `security-mining` profile row remain as a diagnostic compatibility shim for one release. `securityWorkbench.preflightMining` is removed, `securityWorkbench.startAnalysis` no longer accepts `mining`, and new ordinary-analysis module selections reject the historical `mining` ID. Existing Workbench mining projects, reports, evidence, and Session transcripts remain readable, but prompt continuation, recovery, restart, mutation, provider execution, archive, and purge fail with `LEGACY_MINING_READ_ONLY`.

New mining work uses `@deepseek-ai/dsh-security-mining` and `@deepseek-ai/dsh-security-mining-controller`, with one dedicated Session per project and a newly captured immutable source snapshot. The Web profile routes the existing Mining entry to `@deepseek-ai/dsh-client-ui-security-mining`. An optional legacy bridge copies only the old title, objective, source reference, and opaque origin ID into an operator-confirmed successor intake.

The `security_mining_sessions` storage domain now writes version two and continues to read version one. Early Mining v2 projects without a Session remain readable and appear through `securityMining.unbound`; they are never rewritten at startup. An operator may explicitly call `securityMining.adopt` to add a dedicated Session after confirming the existing locked extension plan.

## Migration

1. Remove calls to `securityWorkbench.preflightMining` and remove the `mining` field and `mining` module ID from `securityWorkbench.startAnalysis` requests. Keep `startAnalysis` only for ordinary security analysis.
2. Mount `@deepseek-ai/dsh-security-mining` before `@deepseek-ai/dsh-security-mining-controller`, then replace mining creation with `securityMining.preflight`, `securityMining.create`, and an `acquire` action through `securityMining.run`. Retain the returned dedicated Session ID.
3. For Web composition, mount `@deepseek-ai/dsh-client-ui-security-mining` after `@deepseek-ai/dsh-experimental-client-ui-security-analysis`. Mount `@deepseek-ai/dsh-client-ui-security-mining-legacy-bridge` to expose the operator-confirmed successor action.
4. Do not rewrite or delete historical Workbench mining storage. Open it read-only for reports and evidence, or create a v2 successor and confirm that it has a new project ID, Session ID, and snapshot.
5. If `securityMining.unbound` lists an early v2 project, inspect its locked extension plan and use `securityMining.adopt` with a new stable operation and Session ID. Do not synthesize bindings by editing storage.
6. Run `dsh --profile security --dump-config` and confirm the `security-mining-v2` core and controller rows are present. Create one ordinary analysis and one Mining v2 task; confirm the latter opens its dedicated Session and the old task rejects continuation with `LEGACY_MINING_READ_ONLY`.
