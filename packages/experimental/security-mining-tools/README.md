---
description: "Session-scoped model tools for reading and advancing the fixed security mining v2 lifecycle."
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining-tools

English | [中文](README.zh.md)

## Summary

Give the model two mining-v2 tools: `security_mining_scope` reads the project bound to the current Session, and `security_mining_run` applies one typed fixed-lifecycle action. Project identity always comes from the calling Agent Session. The tool input cannot select another project or perform authenticated human signoff.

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

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[`src/index.ts`](src/index.ts) registers both tools, validates every action with a discriminated zod union, derives the operation identity, and calls the controller with the current Agent id. The controller maps that Session to the project and owns all durable mutations. Tool results are canonical JSON and therefore remain reconstructable from the Session log.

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

### Mining scope and command

#### What the model sees

The model sees stable schemas for the `security_mining_scope` read tool and the discriminated `security_mining_run` command tool. Scope output names the current lifecycle state and revision before a transition. Command output returns the exact durable project, snapshot, run, finding, or review batch created by that call. The schema and descriptions state that human signoff is unavailable.

#### Token effect

The two schemas add a fixed prompt cost while the preset is active. Scope and command calls append their arguments and bounded JSON results to history.

#### KV Cache effect

Unchanged schemas preserve the request prefix. New project facts append through tool results and do not rewrite earlier messages.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Dedicated Session required** — calls outside a Session bound by the mining controller fail.
- **Complete scope view** — the first version returns one bounded complete view rather than paginated finding and run collections; deployments should set `maxResultBytes` for their expected project size.
- **No human signoff** — final decisions are available only through the authenticated controller Remote method.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
