---
description: "Operator-confirmed intake-only bridge from historical Workbench mining tasks to Mining v2."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-security-mining-legacy-bridge

English | [中文](README.zh.md)

## Summary

Open Mining v2 creation from a historical Workbench mining task after an operator confirms the transition. The bridge carries only the old title, objective, local source reference, and opaque origin ID into the new intake. Mining v2 then performs a fresh preflight, creates a dedicated Session, and captures a new snapshot. Old evidence, plans, executions, reports, and side effects remain read-only and are not copied.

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

Mount the bridge with the historical security workbench and the Mining v2 creation UI.

### When to choose it

Choose this package only while operators still need to migrate historical Workbench mining tasks individually. Omit it when no historical tasks remain or when operators should enter Mining v2 without prefilled legacy metadata.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-client-ui-security-mining-legacy-bridge'
```

The package has no configuration fields. It consumes the typed `security.workbench.legacy-mining.actions` single slot; the general workbench remains usable without this contribution.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The browser contribution confirms the transition and forwards intake metadata to the Mining v2 creation slot. It owns no Host service and does not read the historical Workbench evidence domain.

| Source | Responsibility |
| --- | --- |
| [`src/client/index.tsx`](src/client/index.tsx) | Browser action, confirmation, and Mining v2 intake handoff. |
| [`src/index.ts`](src/index.ts) | Client plugin entry point. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Mining v2 client UI](../client-ui-security-mining/README.md) — successor task creation and progress.
- [Security workbench client UI](../client-ui-security-analysis/README.md) — historical read-only task surface.
- [Mining Session controller](../security-mining-controller/README.md) — durable successor binding and lifecycle.

-----

<a id="model-experience"></a>
## Model Experience

### Confirmed successor intake

#### What the model sees

The bridge button and confirmation copy are browser-only. After confirmation, the Mining v2 controller records the successor `security-mining-objective` and subsequent Mining tool activity in the dedicated Session; historical evidence is not inserted into model context.

#### Token effect

The bridge adds no model tokens itself. The successor objective and later Mining tool calls consume context according to their recorded text and result sizes.

#### KV Cache effect

The bridge adds no system prompt or tool schema. The successor Mining Session retains its fixed prompt and tool-schema prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **Local source only** — only a saved local source path can prefill a local-directory successor; a missing path requires operator input in the Mining v2 form.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
