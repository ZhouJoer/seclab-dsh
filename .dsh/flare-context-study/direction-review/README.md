---
description: "Opt-in local research checks, source references, consultation limits, and synthetic validation."
kind: "package-reference"
---
# Local direction review

English | [中文](README.zh.md)

## Summary

Check a consequential research premise against original observations before using it to exclude candidates or expand a search. Record observations separately from interpretations, request a bounded independent review, and retain uncertainty in progress handoffs. Reviews can propose executable checks; they do not certify scientific conclusions.

This private file plugin is optional, disabled by default, and outside the published workspace packages and shipped profiles. Its directory retains the local study layout; the versioned files contain general mechanisms and synthetic tests, not task records or deployment settings.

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

Run a small distinguishing check directly. Ordinary observations, installation commands, directory operations and tool counts do not themselves require an Advisor. When a subsequent operation adopts a premise, register `pendingDecision` together with `dependentOperation: {name, arguments}` using `premise_check save` or `submit`. Only that exact registered operation is gated. Different registered operations retain separate decisions.

`save` records progress using observations, interpretation and the next check. `prepare` previews the same record but does not save it. `submit` records two explanations, their predicted outcomes and an executed check. A normal checkpoint without an operation binding is an unverified handoff. A saved receipt, a model’s supported assessment and a completed tool call do not establish scientific validity.

By default, automatic review targets an experiment’s public interpretation when it is about to guide a subsequent configured operation. The packet contains reconstructable producer code, actual output, the interpretation and the next operation. `automaticInterpretationSignals` defaults to `[]`, so eligibility does not depend on fixed words; only an explicitly nonempty list filters candidates by wording. The optional `before-execution` stage reviews eligible generated scripts before execution. A trailing `Out-String -Width` with a positive integer preserves producer association as formatting metadata; it does not certify the measurement.

The recorded Python invocation may include the literal `-X utf8` option. Even without an independent source observation, a proposed script write or edit can receive review when the adjacent explanation cites the completed experiment by call ID, result sequence or a quoted value from its output. The packet identifies the missing input so the reviewer can assess the scope of the inference.

A concrete `check-required`, `insufficient-evidence` or proposal-only result blocks the reviewed operation. Independent checks and unrelated observations continue through normal permissions. Automatic coverage gaps caused by limits or incomplete delivery remain `unreviewed` and allow ordinary unregistered operations; known concerns and explicit registrations retain their stricter gates. A suggestion cannot bypass another operation’s registration.

<a id="evidence-and-delivery"></a>
## Evidence and delivery

Original tool results receive a compact logged source handle. `callId`, result sequence and workbench evidence IDs resolve to actual recorded calls; locator arguments are untrusted navigation data. `inspect` is optional and exposes reference diagnostics without another model request or copying full outputs. Invalid references retain explicit diagnostics and cannot become completed evidence.

Execution receipts describe host-observed completion, exit status, cancellation, timeout and output completeness. A process exiting successfully does not establish that every substep or measurement was valid. Failed, truncated, spilled or unavailable sources keep their limitations. An experiment executed in the current user request may retrieve an earlier native observation only when its producer explicitly references the same asset ID or an unambiguous absolute path in a trusted asset mapping. These sources are marked `previous-request`; they neither inherit an earlier review’s permission nor establish that input files remain unchanged.

Reviews accept one complete JSON object or one complete JSON code block followed by ordinary explanation. Multiple candidates, truncation, missing required fields and invalid references cannot be silently repaired into success. When an otherwise valid `observe` response suggests an unavailable tool, the host delivers the rationale and resolved evidence references as an observation. It omits the suggested action and marks the operation `unreviewed`. A usable proposed check remains advice until executed and assessed.

Final handoff review checks the certainty of the public answer. Evidence selection keeps explicit references and recent checks, then searches older outputs for named numeric fields, digests and other literals within the packet budget. A complete digest matching a quoted prefix can retrieve the original observation. The reviewer still has to check what was compared. The host preserves the original answer and appends a source-linked correction or an explicit unreviewed notice when required.

With Advisor enabled in `normal` mode, a registered checklist can finish locally. Every required item must pass and each result must cite its own accepted evidence. The host verifies saved artifacts and cited calls during the commit and records that no automatic review ran. Turning Advisor off never selects local acceptance. In `proactive` mode a text reviewer sees attachment metadata and needs readable evidence for the same result. Metadata alone cannot support a claim.

Help, scope and progress calls produce no original-source notice. For tasks with a checklist, each result must name a unique accepted `requirement`. Include all required items. Set both `evidenceIds` and `toolCallIds` to `[]` to reuse that item's accepted evidence. The reviewer receives a partial tool log only when the same item records its coverage and the original calls can be verified from complete, successful results in the current session.

Completion review uses the original objective, selected source excerpts, prior work notices and the submitted results. For a checklist it includes each accepted item's title, criterion, coverage and evidence IDs. Missing required items and uncited results stop submission before a consultation. One review covers all results. Approval of several results requires a reason and a matching source for each, in order. A shared observation can support several results. A substitute experiment leaves an explicitly requested check outstanding. Reports distinguish independent discovery from reproduction using earlier work.

When a mistyped call ID shares a unique hexadecimal prefix with a completed call, the error identifies the record to inspect before resubmission. Oversized declarations report the packet size, byte limit and largest cited sources so the author can select narrower evidence.

With `completionReviewEnabled`, the host checks the final answer against receipts from the current user request even when automatic Advisor calls are off. A checkpoint, a progress update and a passed check all record partial progress. A scoped report can use any headings. A claim that the whole objective was achieved triggers a revision. After an unsuccessful completion submission, the report opens with “Partial completion” if only an intermediate result was verified, or “Result obtained, acceptance pending” if the requested endpoint was directly observed. Sections such as “Observed” and “Remaining gap” give the measurement, its scope and the outstanding requirement. An explanation can be reported as verified when the evidence distinguishes it from the alternatives. Formal acceptance requires a committed completion receipt.

A conflicting answer can receive one text-only revision from the main model. The revision must deliver the report in chat using existing evidence. A new user request supersedes a pending revision. Each section can include subheadings above its supporting text. If the revision lacks a concrete observation or gap, or still claims overall completion, the host reports a delivery failure.

For a requested Markdown file, `write` checks the report body when the filename or leading title identifies it as a report and the current request has recorded partial progress or an unsuccessful completion submission. An `edit` to such a report checks replacement lines for added claims of overall completion. This check uses only the pending file-tool arguments. The author labels other drafts when writing them and checks their status before sharing. The text-only revision can identify a stale draft in chat. Updating the file requires a tool-enabled step. Users generate official reports from the saved workbench outcome through [the security workbench](../../../packages/experimental/security-analysis/README.md).

<a id="limits-and-lifecycle"></a>
## Limits and lifecycle

Consultations share a per-user-request count, token reservation, interval and cancellation owner. Internal recovery does not reset spending. New human requests reset their allowance; steering changes eligible evidence without erasing already incurred cost. Final handoff reserves consultation capacity, but reservation does not guarantee successful delivery. Unknown usage is conservatively charged against the reservation, not reported as a confirmed bill.

With at least two exploration slots, `reserveInterpretationCall` (default `true`) prevents an automatic interpretation without a measurement citation from using the last slot. The notice identifies the unreviewed operation and the experiment it drew on by their call IDs. A script decision citing its measurement, an explicit registration or a completion check can still use that slot, subject to the shared token budget and interval.

The Advisor has no tools. Closing and finalizing prohibit new research consultations while allowing the designated handoff flow. Cancellation, new user input and plugin disposal stop owned work and prevent late advice from authorizing an old operation or writing an old correction. Deduplication uses recorded user requests, source versions, decisions and results.

<a id="validation"></a>
## Validation

From the repository root, run the synthetic suite:

```sh
pnpm run test:local-direction-review
```

The dedicated configuration resolves workspace source imports and runs real Cordis Loader, AgentLoop and Helper compositions with model and execution fixtures. The blocking CI coverage and plain-unit aggregates include this command; running it does not contact a model provider or activate the plugin in a user profile. Test artifacts stay ignored.

The `.mjs` implementation and these separately configured tests are not included in the repository’s TypeScript build or package-source coverage thresholds. A passing build is not type-check evidence for this plugin. Deployment must additionally verify built dependency resolution and the selected profile; provider efficacy requires a separately authorized real-model evaluation.

<a id="known-limitations"></a>
## Known limitations

The plugin does not infer every implicit premise, parse arbitrary shell programs or observe unlogged file changes. Configured interpretation signals and exact-operation matching can miss semantic equivalents. Source selection and valid JSON do not establish that an experiment or its interpretation is correct. Synthetic tests measure mechanism behavior, not solved research tasks.

Version control admits only explicitly listed source, test and documentation files. Local profiles, verification reports, study logs, raw sessions, credentials, generated artifacts and dependency links remain ignored. Do not force-add them.

## Dev Note

None.
