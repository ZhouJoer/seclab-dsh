# Agent Note: Security analysis and mining v2 keep separate ownership and extension contracts

Status: proposed

English | [中文](2026-12-23-security-analysis-mining-v2-boundaries.zh.md)

## Problem

The security profile currently exposes two mining implementations with different persistence and lifecycle rules. The security-analysis Workbench owns an in-place mining module, while `@deepseek-ai/dsh-security-mining` owns immutable source snapshots and an independent project journal. Product entry points still select the Workbench implementation, so adding mining behavior requires changes across the Workbench controller, model tools, providers, Session integration, and client UI even when the v2 domain already owns the equivalent capability.

Ordinary security analysis has a related extension problem. Module metadata, tool visibility, provider authorization, task setup, and client choices are encoded in separate lists and branches. A plugin can add a tool, but it cannot add one coherent analysis module with its own ordered steps while retaining the Workbench evidence, review, and report rules.

The two products have different state ownership. Sharing a journal, project aggregate, or Session would couple their migrations and failure recovery. Sharing no design rules would repeat the same registration, lifecycle, error, and presentation defects.

## Proposal

`security-analysis` remains the product for ordinary reverse engineering, Web, IoT, and authorized penetration-testing tasks. Its active module and task definitions come from reversible registries. A contribution declares stable identity, model discovery, existing roles, tools, provider operations, ordered analysis steps, and the adapter that turns accepted step output into Workbench evidence. The Workbench continues to own authority, evidence admission, review, and report generation.

`security-mining` v2 becomes the only implementation that creates new mining projects. It keeps a fixed lifecycle from intake and immutable snapshot through analysis, validation, independent machine review, authenticated human signoff, and report. Plugins register versioned stages only at named typed slots. A stage cannot add lifecycle states, advance the project, sign findings, or replace report admission.

A dedicated controller owns the one-to-one binding between each v2 project and its Session. The controller creates and reconciles the pair, exposes the Remote API and Session-scoped model tools, and rejects caller-supplied project identities when a Session binding already determines ownership. Every model-visible objective, project setting, extension plan, stage input, stage result, and report reference is reconstructable from the Session log.

The existing security workbench keeps the Mining navigation position through a typed client contribution. The v2 client package owns mining Remote calls and state. The ordinary-analysis client package does not import that implementation. Legacy Workbench mining records and Session content remain readable, but every mutation, execution, recovery, and prompt continuation is rejected. A user may explicitly create a v2 successor from the retained objective and source reference; the successor captures a new immutable snapshot and does not copy intermediate state.

### Scope boundary

The two products share design requirements for registration disposal, structured errors, persistence compatibility, Session reconstruction, and client presentation. They do not share journals, project types, lifecycle state, Remote state, or implementation helpers whose ownership could move independently.

Committed `security_workbench` and `security_mining_v2` version-one data remain in place. Compatible readers may add successors and optional records according to their owning storage rules, but no migration rewrites, deletes, dual-writes, or silently reinterprets a committed predecessor.

## Alternatives considered

**Move mining v2 into the Workbench controller.** Rejected because one aggregate would own two lifecycle and persistence models. A DSH or Workbench change would again spread into mining execution and recovery.

**Keep both mining implementations writable.** Rejected because users could create projects with different evidence and recovery guarantees from the same product entry. Dual-write or fallback would make the authoritative journal ambiguous after a partial failure.

**Share a generic workflow engine between ordinary analysis and mining.** Rejected because the fixed authorities and completion rules differ. The products share registration and lifecycle design rules, while each keeps purpose-specific types and state.

**Allow mining plugins to provide arbitrary lifecycle graphs.** Rejected because plugin-defined completion, review, or report transitions could bypass immutable snapshots and independent signoff. Named slots provide extensibility without transferring core authority.

## Acceptance criteria

- Existing ordinary analysis, legacy Workbench mining history, and security-mining v2 behavior remain distinguishable in focused tests throughout the migration.
- Five built-in ordinary modules and one fixture module derive discovery, authorization, tools, and ordered steps from the active registries; unloading the fixture removes every contribution.
- A v2 project freezes its extension plan, persists each attempt, resumes only under explicit recovery rules, and cannot reach a completed state without durable snapshot, review, signoff, and report records.
- Every new v2 project owns exactly one dedicated Session, and retries after each creation failure point converge on the same project and Session.
- The shipped Mining entry creates only v2 projects. Legacy Workbench mining is readable and rejects UI, Remote, model-tool, provider, recovery, and prompt write paths.
- Ordinary analysis, v2 mining, and legacy read-only replay each have product-level recorded-session evidence before the cutover is complete.

## Risks

**An incomplete cutover leaves a hidden writer.** The product switch and the central legacy write guard land together. Tests call each Host path directly instead of relying on hidden UI controls.

**Extension metadata drifts from execution.** Registries freeze complete descriptors into durable project state, validate dependencies before work starts, and fail when the required implementation or version is unavailable.

**Session context omits domain input.** Model-facing adapters append the accepted input before invoking domain work, and snapshot tests reconstruct requests from the log without reading a live domain service.

**A broad refactor obscures compatibility defects.** Each implementation phase keeps a focused commit, runs the tests for its persistence and lifecycle surface, and preserves the committed predecessor fixtures.
