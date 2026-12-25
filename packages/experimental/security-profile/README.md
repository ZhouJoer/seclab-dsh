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

The security Web profile disables [Advisor](../../subagent/helper/README.md) by default. During exploration, `/advisor proactive` allows one automatic consultation per user request using the saved API provider or Codex backend. The session log records the question and outcome. This can spend provider quota even with local task review. Automatic and manual consultations share admission checks, interval, timeout and budget. A manual call or a failed automatic attempt prevents further automatic attempts for that request. Use `/advisor normal` for manual help only or `/advisor off` to disable Advisor. Neither command changes the task review method.

Automatic help requires `advisorMinOutputTokens` (32,768) main-model output tokens on the current request. Input, cache reads, summaries and reviews do not count. The `security-review` plugin checks the last `advisorWindowSteps` (8) observation steps since the last consultation. At least `advisorStallSteps` (3), including the latest, must contain only completed checks with usable results. At least two different checks must give different results. Each qualifying check must repeat an earlier input and output unless `advisorStallReviews` (2) consecutive scheduled [progress reviews](../security-analysis/README.md) found no progress on a recorded, unfinished objective. Failed commands, file reads and a single recurring check cannot trigger a call on their own.

The Advisor receives the saved objective, the latest public statement if present and one result excerpt per distinct check, each limited to `advisorExcerptChars` (512) characters. The plugin skips missing objectives and questions larger than `maxRequestBytes`. Advice is unverified. Changing mode or sending new user input cancels pending advice. A single consultation can include several read-only model steps.

The bundle supplies workbench defaults before profile, home and explicit CLI patches. The source launcher initializes the profile and starts standard `dsh`; it does not replace saved workbench configuration. `environmentConfigurationPath` selects `.dsh/security-environments.json` beside the launch directory. Toolbox selections use `.dsh/security-tools.json`; when that file is absent and an existing Harness-home `security/tools.json` is present, the default keeps using the existing file. Explicit `toolConfiguration.path` always selects its own file. The current client connects operator-installed tools and configured Docker images without downloading or installing them. The preset sets `tool-jobs.waitMode: activity` and `maxWaitTimeoutMs: 60000`; ordinary profiles retain completion waits. See the [fork compatibility inventory](../../../scripts/security-compatibility.json) and run `pnpm run check:security-compatibility` after merging upstream; it reports both commit identities and checks built imports, Loader behavior and recorded Session replay. Python must be available on PATH for the analysis fixtures.

The profile mounts [security-mining](../security-mining/README.md) with source snapshots under `.dsh/security-mining-v2/snapshots` in the launch directory and permits HTTPS Git capture from `github.com`. Its GCC adapter uses the Docker Official Image `docker.io/library/gcc` at OCI index digest `sha256:5c2f83335c97e233c80d2bc754bd5c46b2d9c32f236a765a4ac40a59f216c064`, selected because the pinned image provides GCC 16.2.0 and GCC SARIF diagnostics. This deployment pin does not imply certification or endorsement. The profile never pulls the image: preload that exact digest for `linux/amd64`, then launch the profile. Each GCC analyzer container has no network, a read-only root filesystem, a non-root user, dropped capabilities and bounded CPU, memory, PID and wall-clock use. The disposable verified source copy is its only writable Host mount; the container also receives a bounded temporary filesystem at `/tmp`. Docker owns image-layer placement. Configure Docker's data location before pulling when the system drive must remain unused.

The dedicated `security-mining` preset uses the active Mining Session provider and treats the selected Workspace only as Session placement. Project source identity comes from the immutable snapshot captured during acquisition. When the model calls a snapshot read or search tool, returned manifest paths and source excerpts enter the Session log and are sent to that provider on the next request. These tools are enabled by default and have no per-task off switch; do not start or continue a model-driven Mining Session when its provider is not permitted to receive the selected source.

Mining review defaults to the `local` review method and makes no model-review request. When an operator selects `model` or `combined` and runs the independent Mining review, the configured review provider receives the project and finding records, snapshot manifest and coverage, and bounded source excerpts cited by the finding. The worker uses the profile review provider and model when both are configured; otherwise it uses the active Mining Session provider and model. The review question and result remain in the Session log. Use `/review-method local` to stop these model-review requests. Local mode does not affect project creation, snapshot capture, static analyzers, or local project browsing, but this worker cannot advance machine review until `model` or `combined` is selected or another eligible worker is installed.

The profile sets the default `llm-deepseek` request output limit to 65,536 tokens. If a local patch replaces this adapter's `config` to set `models`, keep `maxTokens: 65536` alongside `models` to retain that default. Check the merged settings with `dsh --profile security --dump-config` locally. Explicit model and request limits take precedence. Automatic compaction reserves the effective output limit. The security preset uses `cachedHeadroomTokens` of 16,384 to defer changes to heavily cached input. Rewriting a prefix can still require uncached input on the next request. The summarizer has its own output limit and follows the most recent answering model unless configured separately in [compaction-basic](../../compaction/compaction-basic/README.md). A manual Advisor timeout leaves intermediate observations in the child history for review.

This bundle ships disabled and must be selected explicitly. Compose `@deepseek-ai/dsh-base`, an application bundle, and `@deepseek-ai/dsh-experimental-security-profile` in a dedicated profile. For Web, append `@deepseek-ai/dsh-experimental-security-web-profile`. Launch through `dsh --profile <name>`. Web conversations automatically start tasks with the configured `local` environment, including workspaces outside the launch directory. Exact `taskIntake.workspaces` mappings and saved workspace selections override this default. See [security analysis](../security-analysis/README.md).

-----

The composition includes the fixed offline `packet-capture` provider and Windows device diagnostics. Provision Python dependencies with [`pnpm security:python`](../../../docs/user/guide/security-analysis.md); TShark must be installed separately; browsing never starts a probe. See the [Windows wireless workflow](../../../docs/user/guide/security-analysis.md#windows-wireless) for importing and analyzing recordings.

The existing Playwright MCP provider is available through disabled `security-browser-use` and `security-browser-playwright` entries. Enable both before creating or restoring a Session; the [Web login guide](../../../docs/user/guide/security-analysis.md#browser-login) provides an overlay. The security preset does not implement another browser driver.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

The [security Web profile](../security-web-profile/README.md) loads the `./review` plugin as `security-review`. It registers `premise_check` and task review for top-level sessions using the security preset in any workspace. Model review runs a separate session without tools using the current task provider and model. To use another route, set both `security-review.config.provider` and `security-review.config.model` in a profile patch. Automatic experiment reviews default to `automaticExperimentMaxTokens` of 32,768 output tokens, including reasoning. Unless `automaticExperimentReasoningEffort` is set, they prefer the supported delivery effort (`recoveryReasoningEffort`, default `high`). If unavailable, they use the model’s declared default or its sole supported effort. Without either they use the provider default and skip implicit recovery. An explicit empty effort selects the provider default. When the delivery effort is supported, an incomplete experiment review can use one tool-free delivery request in the original format, with `recoveryMaxTokens` of 16,384 by default. Admission reserves both requests. Other review types use the provider default effort unless configured and require explicit recovery. Setting `recoveryEnabled` to false disables recovery for all reviews. Setting it to true requires a supported delivery effort.

`maxTokensPerTurn` defaults to 400,000 tokens shared by Advisor and reviews. Completed requests count uncached input, cache writes and output. Set `reviewCountCacheReads` to true to include cache reads. Usage records retain the full total. Failed requests and missing usage consume at least the reserved amount. A budget refusal reports counted tokens, cache reads, pending reservations, protected handoff tokens and remaining capacity. Checks without a bound source remain unverified. The save receipt explains how to cite the original call or result.

In model review mode, an exclusion in a public answer can trigger one independent scope check per user request before the next model step. The check compares earlier statements with excerpts from up to eight prior results. If the latest usable result before the claim reports incomplete coverage or a partial page, a single result suffices and `exclusionCoverageSignals` also matches broad claims. An excerpt shortened only for review does not trigger this rule. Without a grounded challenge, the parent still receives a scope reminder for that partial result. A single JSON object may be enclosed in a Markdown code fence without trailing commentary. Only a challenge with a matching result reference and literal quote, an alternative and a discriminating comparison reaches the parent. If only the spaces after a leading label and colon differ, a unique full-line match restores the recorded line. The parent must still evaluate the interpretation. Configure `exclusionReviewSignals` for the working language or set it to an empty array to disable this check. `exclusionReviewPairs` and `exclusionReviewChars` limit the number of results and characters per excerpt.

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
