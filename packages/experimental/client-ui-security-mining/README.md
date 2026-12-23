---
description: "Mining v2 creation, lifecycle, review, signoff, and report UI."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-security-mining

English | [中文](README.zh.md)

## Summary

This experimental Client plugin supplies the Mining v2 creation and project contributions used by the security workbench. It accepts an absolute local directory or an HTTPS Git URL plus revision, runs Host preflight, creates one dedicated Session, captures an immutable source snapshot, and presents the fixed analysis, validation, machine-review, human-signoff, and report stages.

The general security-analysis UI owns only typed creation and project slots. If this package or its generated Host Remote namespace is absent, the workbench reports Mining v2 as unavailable and does not open the legacy mining flow.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Compose `@deepseek-ai/dsh-experimental-security-profile`, `@deepseek-ai/dsh-experimental-security-web-profile`, and the supported Web application through a `dsh` profile. The security Web profile includes this package after the general security workbench contribution. Applications must still launch through `dsh`; this package has no supported standalone entry point.

Choose **New mining task** from the existing security workbench entry. The form shows the inherited Workspace name and full directory and lets the operator select another registered Workspace before creation. Source preflight must succeed before creation. After the first creation attempt, the form locks its intake and retries with the same Workspace, project, Session, and snapshot operation identities. A successful response guarantees the dedicated Session is accounted in that Workspace before the UI opens it.

The workbench task list shows every bound Mining task with its owning Workspace name and full path, current lifecycle stage, run and finding counts, and links to the dedicated conversation and task progress. Project controls follow the persisted Mining v2 projection. Failed reads keep the last loaded project visible and expose reload. Failed mutations keep their exact request for retry. Interrupted projects require explicit resume; blocked extension attempts remain visible with their saved reason. Final human signoff is available only for findings that completed machine review.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The package mounts the generated `securityMining` Remote, registers the `security-mining-project` and `security-mining-list` live resources, and contributes stable components to `security.workbench.mining.creation`, `security.workbench.mining.overview`, and `security.workbench.mining.project`. Product state remains in `@deepseek-ai/dsh-security-mining` and `@deepseek-ai/dsh-security-mining-controller`; React state contains only drafts, retained reads, and request identities used by the current browser flow.

Creation formats the goal, optional build hint, and optional scope note as a versioned Session objective and sends the explicitly selected Workspace identity to the Host. Every model-visible objective is therefore retained in the Session log, while Workspace attachment remains part of the retryable Host creation operation. Extension execution uses only entries locked into the project plan and sends JSON input through the typed controller action.

| Source | Responsibility |
| --- | --- |
| [`src/client/MiningCreation.tsx`](src/client/MiningCreation.tsx) | Source, Workspace, and objective intake. |
| [`src/client/MiningOverview.tsx`](src/client/MiningOverview.tsx) | Live task list and Workspace ownership display. |
| [`src/client/MiningProject.tsx`](src/client/MiningProject.tsx) | Persisted lifecycle, review, signoff, and report controls. |
| [`src/client/resource.ts`](src/client/resource.ts) | Remote resource retention and request state. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Mining Session controller](../security-mining-controller/README.md) — durable project, Session, and Workspace binding.
- [Mining lifecycle core](../security-mining/README.md) — snapshot, evidence, review, and report state.
- [Security workbench client](../client-ui-security-analysis/README.md) — navigation and typed contribution slots.

-----

<a id="model-experience"></a>
## Model Experience

### Dedicated mining Session

#### What the model sees

The model receives the versioned `security-mining-objective` message recorded when the dedicated Session is created, the Mining v2 tool definitions from the security profile, and tool results retained by the Session. Browser-only labels, form drafts, and reload errors are not model input.

#### Token effect

The initial objective and later Mining v2 tool calls consume context according to their recorded text and result sizes. This UI package adds no hidden prompt text.

#### KV Cache effect

The fixed Mining v2 tool definitions remain stable. Project-specific state enters context through recorded tool results instead of changing the system prompt.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The first UI release accepts local absolute directories and HTTPS Git revisions. It does not expose extension selection during creation; configured default activations remain owned by the Host composition.
- Dynamic validation details are performed through the dedicated Session tools. The project page advances the persisted validation stage but does not duplicate provider-specific controls.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
