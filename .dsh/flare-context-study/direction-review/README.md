---
description: "Opt-in local research checks, source references, consultation limits, and synthetic validation."
kind: "package-reference"
---
# Local direction review

English | [中文](README.zh.md)

## Summary

Check consequential research premises against original observations before excluding candidates or expanding a search. Record observations separately from interpretations and preserve uncertainty in progress handoffs. Optional independent review can suggest experiments. Scientific conclusions still require direct evidence.

The [security Web profile](../../../packages/experimental/security-web-profile/README.md) includes review with local checks by default. This directory retains an optional file entry for deployments that select one workspace and the synthetic tests for the shared implementation. Use only one review entry per profile. To keep the workspace entry in a security profile, disable the `security-review` row in that profile's overlay.

## Table of Contents

- [Local mounting](#local-mounting)
- [Research workflow](#research-workflow)
- [Evidence and delivery](#evidence-and-delivery)
- [Limits and lifecycle](#limits-and-lifecycle)
- [Validation](#validation)
- [Known limitations](#known-limitations)

<a id="local-mounting"></a>
## Local mounting

A local deployment mounts [index.mjs](index.mjs) as a file plugin in an existing `dsh` profile. Enabling it requires `enabled: true` and an absolute `workspace`; only matching top-level main sessions are eligible. The profile must supply the injected services and the configured model route. Keep deployment-specific profiles, credentials and workspace paths outside version control. The private manifest is not an npm installation target or a workspace member.

[link-local-dependencies.ps1](link-local-dependencies.ps1) links this checkout’s built dependencies on Windows. It verifies existing junction targets and refuses conflicting entries. Dependency links remain local. [delivery.mjs](delivery.mjs) is a separate optional main-output limit and recovery plugin; [its reference](delivery.README.md) describes that policy. Neither entry launches an application directly.

The validated `Config` exports in the entry modules own available settings and defaults. Review routes, reasoning effort, output limits, source-byte limits, tool categories and consultation budgets are configurable. Enabling a route does not provide credentials or permission to send private material.

<a id="research-workflow"></a>
## Research workflow

Choose review for the current task with `/review-method local`, `/review-method model` or `/review-method combined`. The default `local` checks sources and completion evidence without a reviewer model. Both `model` and `combined` request independent review of critical premises. Only `model` also requests review of the final submission or an outstanding research handoff. `combined` validates completion locally. These choices are independent of the Advisor switch and its `normal` or `proactive` mode.

Run a small distinguishing check directly. Ordinary observations, installation, directory operations and tool counts do not require independent review. When an operation adopts a premise, register `pendingDecision` together with `dependentOperation: {name, arguments}` using `premise_check save` or `submit`. Only that exact operation uses the registration. Local validation requires complete bound sources and rejects contradicted or inconclusive assessments. Independent checks remain available.

`save` records progress using observations, interpretation and the next check. `prepare` previews the same record but does not save it. `submit` records two explanations, their predicted outcomes and an executed check. A normal checkpoint without an operation binding is an unverified handoff. A saved receipt, a model’s supported assessment and a completed tool call do not establish scientific validity.

In either model-assisted method, automatic review normally checks an experiment’s public interpretation before it guides a configured operation. Writes and edits qualify only for files with a configured script extension. The reviewer receives reconstructable producer code, actual output, the interpretation and the next operation. `automaticInterpretationSignals` defaults to `[]`. A nonempty list filters candidates by wording. The optional `before-execution` stage reviews eligible generated scripts before execution. A trailing `Out-String -Width` with a positive integer preserves producer association as formatting metadata without certifying the measurement.

The recorded Python invocation may include the literal `-X utf8` option. Even without an independent source observation, a proposed script write or edit can receive review when the adjacent explanation cites the completed experiment by call ID, result sequence or a quoted value from its output. The packet identifies the missing input so the reviewer can assess the scope of the inference.

A concrete `check-required`, `insufficient-evidence` or proposal-only result blocks the reviewed operation. Independent checks and unrelated observations continue through normal permissions. Automatic coverage gaps caused by limits or incomplete delivery remain `unreviewed` and allow ordinary unregistered operations; known concerns and explicit registrations retain their stricter gates. A suggestion cannot bypass another operation’s registration.

<a id="evidence-and-delivery"></a>
## Evidence and delivery

Original tool results receive a compact logged source handle. `callId`, result sequence and workbench evidence IDs resolve to actual recorded calls; locator arguments are untrusted navigation data. `inspect` is optional and exposes reference diagnostics without another model request or copying full outputs. Invalid references retain explicit diagnostics and cannot become completed evidence.

Execution receipts describe host-observed completion, exit status, cancellation, timeout and output completeness. A process exiting successfully does not establish that every substep or measurement was valid. Failed, truncated, spilled or unavailable sources keep their limitations. An experiment executed in the current user request may retrieve an earlier native observation only when its producer explicitly references the same asset ID or an unambiguous absolute path in a trusted asset mapping. These sources are marked `previous-request`; they neither inherit an earlier review’s permission nor establish that input files remain unchanged.

Reviews accept one complete JSON object or one complete JSON code block followed by ordinary explanation. Multiple candidates, truncation, missing required fields and invalid references cannot be silently repaired into success. When an otherwise valid `observe` response suggests an unavailable tool, the host delivers the rationale and resolved evidence references as an observation. It omits the suggested action and marks the operation `unreviewed`. A usable proposed check remains advice until executed and assessed.

A committed completion receipt skips further handoff review for the same request. For unfinished work, handoff review checks the certainty of the public answer. Evidence selection keeps explicit references and recent checks, then searches older outputs for named numeric fields, digests and other literals within the packet budget. A complete digest matching a quoted prefix can retrieve the original observation. The reviewer still has to check what was compared. The host preserves the original answer and appends a source-linked correction or an explicit unreviewed notice when required.

Every method requires all mandatory items to pass. Each result must cite its own accepted evidence. A single objective can proceed without a checklist when each result cites a complete original observation. The host checks stored artifacts and cited calls during the commit. With local acceptance it records that the final result received no model review. A text reviewer sees attachment metadata and needs readable evidence supporting the same result.

Look up source references with `premise_check inspect`. Successful checks record execution facts in the Session without adding another message to the model. For tasks with a checklist, each result must name a unique accepted `requirement`. Include all required items. Set both `evidenceIds` and `toolCallIds` to `[]` to reuse that item's accepted evidence. The reviewer receives a partial tool log only when the same item records its coverage and the original calls can be verified from complete, successful results in the current session.

Model review of completion uses the original objective, selected source excerpts, prior work notices and the submitted results. For a checklist it includes each accepted item's title, criterion, coverage and evidence IDs. Missing required items and uncited results stop submission before a consultation. One review covers all results. Approval of several results requires a reason and a matching source for each, in order. A shared observation can support several results. A substitute experiment leaves an explicitly requested check outstanding. Reports distinguish independent discovery from reproduction using earlier work.

When a mistyped call ID shares a unique hexadecimal prefix with a completed call, the error identifies the record to inspect before resubmission. Oversized declarations report the packet size, byte limit and largest cited sources so the author can select narrower evidence.

With `completionReviewEnabled`, the host checks the final answer against receipts from the current user request in all three methods. A checkpoint, a progress update and a passed check all record partial progress. A scoped report can use any headings. A claim that the whole objective was achieved triggers a revision. After an unsuccessful completion submission, the report opens with “Partial completion” if only an intermediate result was verified, or “Result obtained, acceptance pending” if the requested endpoint was directly observed. Sections such as “Observed” and “Remaining gap” give the measurement, its scope and the outstanding requirement. An explanation can be reported as verified when the evidence distinguishes it from the alternatives. Formal acceptance requires a committed completion receipt.

A conflicting answer can receive one text-only revision from the main model. The revision must deliver the report in chat using existing evidence. A new user request supersedes a pending revision. Each section can include subheadings above its supporting text. If the revision lacks a concrete observation or gap, or still claims overall completion, the host reports a delivery failure.

For a requested Markdown file, `write` checks the report body when the filename or leading title identifies it as a report and the current request has recorded partial progress or an unsuccessful completion submission. An `edit` to such a report checks replacement lines for added claims of overall completion. This check uses only the pending file-tool arguments. The author labels other drafts when writing them and checks their status before sharing. The text-only revision can identify a stale draft in chat. Updating the file requires a tool-enabled step. Users generate official reports from the saved workbench outcome through [the security workbench](../../../packages/experimental/security-analysis/README.md).

<a id="limits-and-lifecycle"></a>
## Limits and lifecycle

Advisor calls and independent reviews share a per-request count, token budget and minimum interval. `maxPremiseReviewsPerTurn` defaults to two, shared across inconclusive submissions, registered operations and experiment reviews. `model` reserves capacity for final review when handoff review is enabled. Internal recovery and steering preserve spending. A new human request in a new turn resets the allowance. Unknown usage counts against the reservation.

In `combined` mode, `combinedAutomaticReviews` defaults to one optional automatic review per user request. Set it to zero to skip optional reviews. Interpretation requires a linked source or cited measurement. Registered decisions and outstanding concerns still use the shared budget.

With at least two exploration slots, `reserveInterpretationCall` (default `true`) prevents an automatic interpretation without a measurement citation from using the last slot. The notice identifies the unreviewed operation and the experiment it drew on by their call IDs. A script decision citing its measurement, an explicit registration or a completion check can still use that slot, subject to the shared token budget and interval.

Independent reviewers have no tools. Changing the review method cancels an in-flight review. Changing Advisor settings preserves it. Closing and finalizing prohibit new research consultations while allowing handoff. Cancellation, new user input and plugin disposal prevent late responses from authorizing an old operation or appending an old correction. Local validation ignores stored model approvals. Model review reuses decisions only for matching materials.

<a id="validation"></a>
## Validation

From the repository root, run the synthetic suite:

```sh
pnpm run test:local-direction-review
```

The dedicated configuration resolves workspace source imports and runs real Cordis Loader, AgentLoop and Helper compositions with model and execution fixtures. The blocking CI coverage and plain-unit aggregates include this command; running it does not contact a model provider or activate the plugin in a user profile. Test artifacts stay ignored.

The security profile builds the [typed review entry](../../../packages/experimental/security-profile/src/review.ts) and bundles the shared JavaScript modules. The compiler emits those modules without checking their internals. Run the synthetic tests separately and verify the installed plugin through the selected profile. Evaluating model quality requires a separately authorized real-model run.

<a id="known-limitations"></a>
## Known limitations

The plugin does not infer every implicit premise, parse arbitrary shell programs or observe unlogged file changes. Configured interpretation signals and exact-operation matching can miss semantic equivalents. Source selection and valid JSON do not establish that an experiment or its interpretation is correct. Synthetic tests measure mechanism behavior, not solved research tasks.

Version control admits only explicitly listed source, test and documentation files. Local profiles, verification reports, study logs, raw sessions, credentials, generated artifacts and dependency links remain ignored. Do not force-add them.

## Dev Note

None.
