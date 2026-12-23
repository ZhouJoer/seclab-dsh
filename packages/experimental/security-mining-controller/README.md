---
description: "Bind each security mining v2 project to a dedicated Session and expose an authenticated, restart-safe Remote control plane."
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining-controller

English | [中文](README.zh.md)

## Summary

Create each mining-v2 project with a dedicated Session, keep its restart-safe binding receipt, and expose lifecycle operations through the `securityMining` Remote namespace. The controller owns Session identity and orchestration; [`@deepseek-ai/dsh-security-mining`](../security-mining/README.md) owns project, finding, run, and report facts.

Creation can retain a legacy successor identity without granting access to the old Workbench domain.

Operators can explicitly adopt an early v2 project that predates dedicated Sessions; startup never adopts it automatically.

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

Mount the controller after the mining core, Session controller, Workspace registry, Session projection registry, Typert registry, Remote access service, and routed storage-domain facility.

```yaml
- name: '@deepseek-ai/dsh-security-mining'
  config:
    snapshotRoot: /var/lib/dsh/mining-snapshots
- name: '@deepseek-ai/dsh-security-mining-controller'
```

`securityMining.create` reserves a deterministic Session id from the caller operation id, creates that Session under the `security-mining` agent preset, creates the core project with a derived operation id, commits the binding, writes `plugin:security-mining/project-bound`, and queues the initial objective. A request may name one Workspace or an explicit Session directory, but never both; Workspace creation succeeds only after the Session is accounted there. An exact retry returns the same Session and project, and repairs a missing Workspace attachment for an already-created Session. Startup reconciles every durable creation receipt left between these steps. Ordinary Session creation cannot reuse a reserved or bound identity.

The selected Workspace owns Session placement and navigation, not Mining source identity. The project source becomes an immutable snapshot during acquisition, and the dedicated preset does not expose general Workspace file tools. Source inspection and evidence paths resolve through the project snapshot even when unrelated files exist in the Workspace.

Creation may include an optional branded `legacy-workbench-mining` origin. The origin participates in idempotency and remains in the durable binding and Session projection, but grants no access to the old Workbench domain. A successor still receives a new project, Session, and source snapshot.

Projects created by an earlier v2 core before dedicated Session ownership remain available through the read-only `securityMining.unbound` Remote. Startup never rewrites or adopts them. An operator calls `securityMining.adopt` with a stable operation ID, objective, and Session directory; the controller requires the locked extension plan, creates a deterministic Session, and persists its binding without replacing project facts.

The Remote namespace provides `preflight`, `create`, `adopt`, `project`, `projectById`, `list`, `unbound`, `followList`, `follow`, `run`, `cancel`, `resume`, `findings`, `signoff`, and `report`. Session-selected calls carry the existing `session` Remote resource; project-selected reads carry the independent `mining-project` resource. `followList` publishes the live project list, and committed core mutations publish both list and selected-project frames. `run` accepts only the fixed acquisition, analyzer, locked-extension, dynamic-validation, finding, lifecycle, and machine-review actions. It never accepts a caller-supplied project id when invoked through a Session. `signoff` rejects in-process calls without an authenticated Remote peer and derives the durable reviewer id from that peer identity.

The controller registers the `securityMiningProject` Session projection. Its fold validates the binding record, returns the same state reference for unrelated events, and exposes only project id and title to clients. The complete binding remains available to the owning Host service. The initial objective uses the typed `security-mining-objective` message source, so retries detect the already-queued prompt and do not duplicate it.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

[`src/journal.ts`](src/journal.ts) serializes creation and adoption reservations and binding commits. [`src/domain.ts`](src/domain.ts) writes version-three durable records while accepting versions one and two for compatible reads. [`src/projection.ts`](src/projection.ts) owns the plugin record, message source, and pure Session fold. [`src/index.ts`](src/index.ts) reconciles crash points, routes Remote calls, and translates expected controller and mining errors into `security-mining/failed`.

Creation writes the binding table before marking its operation bound. A crash between those writes is safe because retry accepts the matching binding and completes the receipt. Session and core project identities derive from the same caller operation but use separate namespaced digests. The controller never stores a second copy of mutable project state.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Security mining core](../security-mining/README.md) — fixed lifecycle, evidence rules, durable runs, and extension slots.
- [Session projections](../../session/session-projection/README.md) — synchronous folds and client projection delivery.
- [Session controller](../../api/session-controller/README.md) — Session creation, Agent activation, and Remote resources.

-----

<a id="model-experience"></a>
## Model Experience

### Dedicated mining Session

#### What the model sees

The initial user message contains the project title and operator objective. When the dedicated Agent starts, the controller masks inherited tools and rejects unexpected preset-owned tools; only the `security_mining_*` lifecycle and immutable-snapshot source tools plus planning tools remain. General Workspace read, search, execution, and write tools are absent, as is final human signoff. Tool results and their arguments remain in the Session log, while the binding record retains source selection and the locked extension plan.

#### Token effect

One objective message and the selected preset schemas enter the first request. Project reads and commands append ordinary bounded tool results; the controller adds no repeated system prompt section.

#### KV Cache effect

The preset and tool schemas remain stable across turns. Project updates append after the cached prefix, and the Session binding projection does not alter model input.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- **One project per Session** — a bound Session cannot be reassigned, and a project cannot acquire a second controller binding.
- **Startup reconciliation is asynchronous** — the service becomes available while incomplete creations continue reconciling; their exact create operation remains safely retryable when an external dependency is unavailable.
- **Remote authorization is composition-owned** — the package declares `session` and `mining-project` resources, but non-owner policies decide which principals receive either resource.
- **Mutation delivery is process-local** — committed core mutations publish follow frames while the Host is running; reconnecting clients reload durable state rather than replaying missed frames.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
