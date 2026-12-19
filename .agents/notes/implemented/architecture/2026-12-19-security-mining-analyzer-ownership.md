# Agent Note: Security mining owns analyzer execution and keeps tool output as leads

Status: implemented

English | [中文](2026-12-19-security-mining-analyzer-ownership.zh.md)

## Problem

The security-mining flow reviews untrusted open-source snapshots with several static tools. Each tool needs different arguments and result parsing, but source integrity, process termination, output limits, cleanup, run identity, and evidence admission must stay consistent. Letting each integration own those concerns would make a missing tool, timeout, truncated result, or failed cleanup easy to misreport as “no findings.”

Tool warnings also have a different status from report findings. Cppcheck and compiler analysis can identify use-after-free and out-of-bounds paths worth validating, but they do not establish reachability, exploitability, or complete path feasibility. The main report requires dynamic confirmation or a complete static proof plus independent machine review and human signoff.

The execution environment is a separate deployment decision. Implicitly downloading tools, changing the Host executable search path, or selecting a rolling Kali environment would make two runs with the same snapshot depend on unrecorded mutable state.

## Decision

`@deepseek-ai/dsh-security-mining` owns a reversible analyzer registry and the complete lifecycle of every registered analyzer run.

- `MiningAnalyzerAdapter` declares an id, title, supported source languages, and an `inspect` implementation. Plugins contribute adapters through `ctx.effect(() => ctx.securityMining.registerAnalyzer(adapter))`; duplicate ids fail and disposal removes only the matching registration.
- The core runner verifies every manifest file while creating a disposable `.analysis-*` directory below `snapshotRoot`. An adapter receives that directory, detached manifest entries, cancellation, and a no-shell command executor. The executor owns executable resolution, deadlines, bounded stdout and stderr, termination observation, and cleanup.
- The runner stamps every lead and coverage diagnostic with the registered analyzer id. A completed result records the tool-reported version and a SHA-256 digest of the exact command plan plus the shared output and process-cleanup limits.
- `runAnalyzer` creates an idempotent record in the `security_mining_v2` `analyzer_runs` table. Running work becomes `completed`, `failed`, or `cancelled`; startup changes a record left running by the previous process to `interrupted`. Tool resolution, parsing, timeout, truncation, process observation, and cleanup failures never become an empty completed result.
- Tools remain deployment-owned. The package resolves configured commands in the mounted subprocess provider and never installs Python, Cppcheck, Clang, GCC, Docker, or Kali. The provider determines the execution environment.
- Static analyzer results remain validation leads. They cannot enter `proposeFinding` until a separate run supplies dynamic confirmation or a complete static proof; the existing independent machine review and authenticated human signoff rules still apply.

The first registered implementations are Cppcheck and Clang Static Analyzer for C and C++, plus GCC `-fanalyzer` for C. Cppcheck emits XML for one verified tree; the adapter retains only exact error-severity use-after-free and out-of-bounds checker ids. Clang analyzes each selected translation unit without linking, explicitly enables the managed major-memory checkers, consumes SARIF 2.1.0 from stdout, and distinguishes UAF messages from leak and double-free messages emitted by the same checker. GCC selects `.c` files, compiles each independent translation unit without linking, consumes SARIF 2.1.0 from stderr, and retains only `-Wanalyzer-use-after-free` and `-Wanalyzer-out-of-bounds` as major leads. Temporary compiler output stays inside the disposable analysis copy. Compiler errors, missing includes, analyzer complexity limits, unmapped selected locations, missing eligible translation units, and configured translation-unit limits remain coverage diagnostics. None of the adapters runs project build scripts or links target programs.

## Alternatives considered

**Let every adapter copy source and run its own subprocesses.** Rejected because integrity checks, cancellation, output truncation, process cleanup, and failure classification would diverge between tools. The shared runner owns those security and lifecycle obligations.

**Download missing tools into snapshot storage.** Rejected because network access and mutable package repositories would become part of an audit without an explicit operation. Tool installation needs its own pinned, verified facility and does not belong in immutable source storage.

**Use Kali as the implicit validation environment.** Rejected because a rolling image does not identify the compiler and analyzer bytes used by a run. A deployment can select a container-backed subprocess provider explicitly; the mining package does not choose one.

**Run the project's build system or import its compile database in the first compiler adapters.** Rejected for the first implementation because build scripts execute project code and compile-database paths need separate validation. Clang and GCC analyze standalone translation units, and missing definitions or includes remain visible coverage diagnostics.

**Promote high-confidence analyzer warnings directly into the main report.** Rejected because tool confidence is not the evidence rule. The report continues to require dynamic confirmation or a complete static proof and both review decisions.

## Consequences

- New analyzers reuse one snapshot, subprocess, cleanup, and durable-run implementation, while their tool-specific code selects files, arguments, rules, and normalization.
- Operators install and pin tools outside this package. A missing or incompatible tool produces a durable failed run, and changing tool configuration requires a new operation id for a new execution.
- The first Clang and GCC implementations can miss project-specific paths because they do not consume a build system or compile database. Coverage diagnostics prevent that limitation from becoming a full-coverage claim.
- Disposable source copies consume space under `snapshotRoot` while a run is active. They are removed after process settlement; inability to confirm removal fails the run.
- Analyzer leads do not weaken the report gate. Dynamic validation, independent machine review execution, authentication, and signoff UI remain separate capabilities.
