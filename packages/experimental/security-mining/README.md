---
description: "Create restart-safe source security review projects with guarded lifecycle changes and fixed major-vulnerability scope."
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining

English | [中文](README.zh.md)

## Summary

Create durable full-review projects and evidence-gated major security findings for local source directories or a Git URL and revision. Every mutation uses an idempotency key, and project transitions also use an expected revision. A Host restart marks active work as interrupted until a caller resumes it. Main reports contain only findings backed by dynamic confirmation or a complete static proof, accepted by an independent machine run, and signed off by an authenticated human identity.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the service after a routed `storageDomain` facility, then create and advance projects through `ctx.securityMining`.

### Minimal configuration

```yaml
- name: '@deepseek-ai/dsh-security-mining'
```

The row waits for `ctx.storageDomain`. The composition that mounts it must also configure the storage hub, a key-value backend, and `@deepseek-ai/dsh-storage-domain`.

Callers provide a stable `operationId` for every create or transition. A transition also provides `expectedRevision`; a stale revision fails with `MINING_STALE_REVISION`, while reusing an operation id for different input fails with `MINING_OPERATION_REUSED`. Successful retries return the project snapshot produced by the first call, even when later operations have advanced the current project.

The lifecycle is `draft` → `acquiring` → `reviewing` → `validating` → `awaiting-machine-review` → `awaiting-signoff` → `completed`. Failure and cancellation are explicit terminal states. Restart recovery changes active work to `interrupted`; only an explicit `resume` transition restores its previous active state. Completion records an independent machine-review id and the authenticated human reviewer id supplied by the calling access layer.

`proposeFinding` admits only `high` or `critical` use-after-free, out-of-bounds, command-injection, and remote denial-of-service findings while the project is validating. Its evidence is either a reproducible dynamic confirmation with artifact references, or a static proof with entry point, dangerous operation, ordered trace, required preconditions, and eliminated alternatives. `reviewFinding` rejects a reviewer run that produced the evidence. `signoffFinding` records the authenticated human decision, and `report` derives a view containing only findings accepted at both review stages; unreviewed and rejected findings contribute only to `omittedFindings`.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The service is the only writer of the `security_mining_v2` storage domain. Its journal serializes mutations and stores each operation fingerprint with the exact project or finding result, while expected revisions prevent independent project operations from silently overwriting each other. Persisted records use tagged state unions, and startup converts every active project state into an interrupted record before the service becomes available. Reports are derived from durable findings instead of stored as a second source of truth.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `ctx.securityMining` service and lifecycle |
| [`src/types.ts`](src/types.ts) | Project states, sources, checks, and requests |
| [`src/journal.ts`](src/journal.ts) | Serialized mutations, idempotency, revision checks, and restart recovery |
| [`src/domain.ts`](src/domain.ts) | Versioned durable record schemas |
| [`src/error.ts`](src/error.ts) | Stable failure codes |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Storage domain](../../storage/storage-domain/README.md) — routed durable records used by the project journal.
- [Experimental packages](../README.md) — maturity and composition policy for this capability.
- [Legacy security analysis](../security-analysis/README.md) — the existing workbench retained separately from mining-v2.

-----

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits describe the current package rather than promised background work.

- **This package does not inspect source yet.** Source acquisition, immutable snapshot manifests, C/C++ analysis, Python command-injection execution, machine review execution, authentication, and signoff UI are not implemented here; trusted callers submit their results through the guarded service methods.
- **Evidence completeness is structural.** The service requires every proof field and enforces independent run identities, but it cannot establish that submitted facts or identities are truthful. Sandboxed validators, review workers, and authenticated Remote callers must supply them.
- **The service is not in a default profile or bundle.** Operators must compose it explicitly with storage infrastructure, and no Web interface currently consumes it.
- **Operation receipts are retained with each project.** The current journal does not compact old idempotency records, so projects with many transitions retain those result snapshots.
- **Local paths and Git locations are declarations only.** The service does not currently prove that a local directory exists, resolve a Git revision, inspect dirty state, or identify submodule and Git LFS coverage gaps.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
