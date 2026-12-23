---
description: "Session-scoped model tools for reading and advancing the fixed security mining v2 lifecycle."
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining-tools

English | [中文](README.zh.md)

## Summary

Give the model six mining-v2 tools: `security_mining_scope` and `security_mining_run` control the project bound to the current Session, while `security_mining_snapshot`, `security_mining_glob`, `security_mining_search`, and `security_mining_read` inspect only its immutable source snapshot. Tool input cannot select another project, read the Session Workspace, or perform authenticated human signoff.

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

Mount this function plugin inside the dedicated `security-mining` Agent preset after the root Host has mounted [`@deepseek-ai/dsh-security-mining-controller`](../security-mining-controller/README.md).

```yaml
- name: '@deepseek-ai/dsh-security-mining-tools'
  config:
    maxResultBytes: 262144
```

`security_mining_scope` returns project revision and state, locked extensions, findings, analyzer runs, dynamic-validation runs, extension attempts, review batches, and the current report when one exists. `security_mining_run` accepts `acquire`, `run-analyzer`, `run-extension`, `run-dynamic-validation`, `propose-finding`, `complete-analysis`, `complete-validation`, `review-findings`, and `complete-machine-review`. Every mutation derives its idempotency key from Session id and tool call id. `maxResultBytes` rejects an oversized result rather than silently truncating project facts.

`security_mining_snapshot` identifies the captured source and reports bounded coverage gaps without returning its storage directory. `security_mining_glob` lists manifest paths, `security_mining_search` performs a bounded literal search with explicit omission counts, and `security_mining_read` returns a bounded UTF-8 line window after verifying the file against the manifest. `snapshotMaxCoverageGaps`, the `read*`, `globMaxResults`, `patternMaxChars`, and `search*` settings bound those results and the work used to produce them.

The four snapshot tools are available by default in the dedicated Mining Session. A source path or excerpt returned by a tool enters that Session log and is sent to the configured model provider on the next model request. To prevent that flow, do not start or continue the model-driven Mining Session; use a provider that is permitted to receive the selected source when model-driven review is required.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[`src/index.ts`](src/index.ts) registers the lifecycle tools, validates every action with a discriminated zod union, derives the operation identity, and calls the controller with the current Agent id. [`src/snapshot-tools.ts`](src/snapshot-tools.ts) resolves the same Session binding before every source operation and reads through the core manifest-checking snapshot reader. Tool results are canonical JSON and therefore remain reconstructable from the Session log.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Mining Session controller](../security-mining-controller/README.md) — Session binding, Remote API, and human signoff.
- [Security mining core](../security-mining/README.md) — action semantics and evidence admission.
- [Tool authoring](../../../docs/cookbook/adding-a-tool.md) — tool results and presentation requirements.

-----

<a id="model-experience"></a>
## Model Experience

### Mining lifecycle and source snapshot

#### What the model sees

The model sees stable schemas for `security_mining_scope`, `security_mining_run`, and four immutable-snapshot tools. Scope output names the current lifecycle state and revision before a transition. Snapshot output distinguishes the declared source from Workspace placement, and every source result identifies the bound snapshot. Command output returns the exact durable project, snapshot, run, finding, or review batch created by that call. Human signoff is unavailable.

#### Token effect

The six schemas add a fixed prompt cost while the preset is active. Lifecycle and source calls append their arguments and bounded JSON results to history. The dedicated preset omits the broader Workspace file schemas.

#### KV Cache effect

Unchanged schemas preserve the request prefix. New project facts append through tool results and do not rewrite earlier messages.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Dedicated Session required** — calls outside a Session bound by the mining controller fail.
- **UTF-8 source reading** — binary and invalid UTF-8 files remain in snapshot coverage but are not returned as model text; search reports those omissions.
- **Complete scope view** — the first version returns one bounded complete view rather than paginated finding and run collections; deployments should set `maxResultBytes` for their expected project size.
- **No human signoff** — final decisions are available only through the authenticated controller Remote method.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
