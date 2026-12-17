---
description: "Optional security workbench composition."
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-security-profile

English | [中文](README.zh.md)

## Summary

View security projects, checks, environments and evidence inside the conversation. This optional extension retains ordinary chat and tool cards. The security domain checks authority for every action. External tools require separate configuration.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

The bundle supplies workbench defaults before profile, home and explicit CLI patches. The source launcher initializes the profile and starts standard `dsh`; it does not replace saved workbench configuration. `environmentConfigurationPath` selects `.dsh/security-environments.json` beside the launch directory. Toolbox installations use `.dsh/security-tools.json`; when that file is absent and an existing Harness-home `security/tools.json` is present, the default keeps using the existing file. Explicit `toolConfiguration.path` always selects its own file. The preset sets `tool-jobs.waitMode: activity` and `maxWaitTimeoutMs: 60000`; ordinary profiles retain completion waits. See the [fork compatibility inventory](../../../scripts/security-compatibility.json) and run `pnpm run check:security-compatibility` after merging upstream; it reports both commit identities and checks built imports, Loader behavior and recorded Session replay. Python must be available on PATH for the analysis fixtures.

The profile sets the `llm-deepseek` adapter's default request output limit to 65,536 tokens. Per-model caps and explicit request limits take precedence. Automatic compaction uses the effective request limit when computing pressure. The summarizer has its own output limit and follows the most recent answering model unless configured separately in [compaction-basic](../../compaction/compaction-basic/README.md). The security preset sets `cachedHeadroomTokens` to 16,384 to defer automatic rewrites of largely cached input. A manual advisor timeout leaves intermediate observations in the child history for review.

This bundle ships disabled and must be selected explicitly. Compose `@deepseek-ai/dsh-base`, an application bundle, and `@deepseek-ai/dsh-experimental-security-profile` in a dedicated profile. For Web, append `@deepseek-ai/dsh-experimental-security-web-profile`. Launch through `dsh --profile <name>`. Web conversations automatically start tasks with the configured `local` environment, including workspaces outside the launch directory. Exact `taskIntake.workspaces` mappings and saved workspace selections override this default. See [security analysis](../security-analysis/README.md).

-----

The composition includes the fixed offline `packet-capture` provider and Windows device diagnostics. Provision Python dependencies with [`pnpm security:python`](../../../docs/user/guide/security-analysis.md); TShark must be installed separately; browsing never starts a probe. See the [Windows wireless workflow](../../../docs/user/guide/security-analysis.md#windows-wireless) for importing and analyzing recordings.

The existing Playwright MCP provider is available through disabled `security-browser-use` and `security-browser-playwright` entries. Enable both before creating or restoring a Session; the [Web login guide](../../../docs/user/guide/security-analysis.md#browser-login) provides an overlay. The security preset does not implement another browser driver.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

The [security Web profile](../security-web-profile/README.md) loads the `./review` plugin as `security-review`. It registers `premise_check` and task review for top-level sessions using the security preset in any workspace. Model review runs a separate session without tools using the current task provider and model. To use another route, set both `security-review.config.provider` and `security-review.config.model` in a profile patch. Automatic experiment reviews default to `automaticExperimentMaxTokens` of 32,768 output tokens, including reasoning. Unless `automaticExperimentReasoningEffort` is set, they prefer the supported delivery effort (`recoveryReasoningEffort`, default `high`). If unavailable, they use the model’s declared default or its sole supported effort. Without either they use the provider default and skip implicit recovery. An explicit empty effort selects the provider default. When the delivery effort is supported, an incomplete experiment review can use one tool-free delivery request in the original format, with `recoveryMaxTokens` of 16,384 by default. Admission reserves both requests. Other review types use the provider default effort unless configured and require explicit recovery. Setting `recoveryEnabled` to false disables recovery for all reviews. Setting it to true requires a supported delivery effort.

In model review mode, an exclusion in a public answer can trigger one independent scope check per user request before the next model step. The check compares earlier statements with excerpts from up to eight prior results. It shares the review budget and protects the handoff reservation. Only a challenge with a matching result reference and literal quote, an alternative and a discriminating comparison reaches the parent. If only the spaces after a leading label and colon differ, a unique full-line match restores the recorded line. The parent must still evaluate the interpretation. Configure `exclusionReviewSignals` for the working language or set it to an empty array to disable this check. `exclusionReviewPairs` and `exclusionReviewChars` limit the number of results and characters per excerpt.

The Host patch mounts domain services and dedicated providers. The bundle registers the declarative security preset with `agent-preset-registry`; the Web patch selects it as the default. The security preset includes native file reading, writing, editing and search, PowerShell on Windows or Bash on POSIX, jobs, goal, todo, security methods, web lookup and compaction. The coordinator and collecting roles can run workspace scripts under inherited DSH permissions; research and reviewer roles retain evidence-only access. Delegation composes the parent's preset before applying the child's role filter. Default profiles and agent-loop are unchanged. No invariant companion is published because this package owns disposable composition registrations; the domain owns business state.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Experimental packages](../README.md)
- [Architecture](../../../docs/architecture.md)

-----


This profile enables automatic [continuous improvement](../security-analysis/README.md#continuous-improvement) after five minutes of task inactivity. The analysis uses a separate model Session and adds model usage; set `security-workbench.config.evolution.auto` to false in an overlay to keep manual analysis only.

<a id="model-experience"></a>

## Model Experience

### Security context

#### What the model sees

The preset exposes the shared `skill` loader. Security method summaries enter the logged skill catalog; selected method bodies are loaded as tool results. `security_scope` belongs to the domain service and records project state in the Session. Completed checks leave a Session record bound to the call and the result digest. They add no separate message to the model. Use `premise_check inspect` to look up a missing reference. Incomplete executions display a warning when the tool has not already reported an error. A checkpoint keeps the analysis, its verification status and the next action separate. Shortened notes retain the original text in the tool call. A later `contradicted` submission blocks previously registered operations with the same claim and scope, even when the submission names no operation. Reassess the evidence and register the affected operation again. Review preserves the caller’s operation ID and revision for checkpoints submitted through `security_command`.

#### Token effect

The security preset sets `readDefaultLimit` to 256 lines. The model can request a wider window up to `readLimit` (2,000 by default) or use `offset` to continue. This profile sets `analysisTurnTokens` to 360,000 exploration tokens per user-requested analysis, including internal continuations; the service default is 120,000. Uncached input, cache writes and output count by default. Set `analysisCountCacheReads: true` to include repeated cache reads. Complete provider usage remains logged, so this allowance is not a billing total or context-window limit. The profile allows five bounded wrap-up tool steps for existing-evidence inspection, checkpoint preparation and saving; these steps do not permit new exploration. The [analysis service](../security-analysis/README.md#model-experience) provides a final checkpoint when exploration reaches its allowance.

#### KV Cache effect

Tool definitions and workflow guidance remain stable. Pruning an earlier result changes the request prefix. The next request can use fewer input tokens yet count more toward the allowance when the provider reports fewer cache reads. The security profile sets `spill-policy.maxInlineTokens` to 6144. When a large result spills to disk, use the path in the retained preview to read the relevant passage before relying on it.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The panel reloads on open, connection reset, refresh and mutations; provider progress still requires refresh. Use ordinary jobs and Session navigation for child details. Tool availability and outstanding environment acceptance are documented in [security analysis](../security-analysis/README.md).

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer working notes (non-authoritative)</summary>

None.

</details>
