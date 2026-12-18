---
description: "Capture immutable source snapshots and create restart-safe, evidence-gated major security review projects."
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining

English | [中文](README.zh.md)

## Summary

Capture bounded, content-addressed source snapshots from local directories or an allowed HTTPS Git URL and revision. Inspect Python shell-command flows and collect selected C/C++ memory-safety leads without executing project code. Create durable full-review projects and evidence-gated major security findings over those snapshots. Every mutation uses an idempotency key, and project transitions also use an expected revision. Main reports contain only findings backed by dynamic confirmation or a complete static proof, accepted by an independent machine run, and signed off by an authenticated human identity.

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
  config:
    snapshotRoot: /var/lib/dsh/mining-snapshots
    allowedGitHosts:
      - github.com
```

The row waits for `ctx.storageDomain` and `ctx.subprocess`. The composition that mounts it must also configure the storage hub, a key-value backend, `@deepseek-ai/dsh-storage-domain`, and a subprocess provider. `snapshotRoot` is required and absolute. `allowedGitHosts` defaults to empty, so remote capture stays disabled until an operator names each accepted HTTPS hostname. Python and cppcheck must be available in the subprocess execution world, or their executable fields must name installed replacements. The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-security-mining) owns all resource, Git command, and analyzer limits.

`captureSnapshot` copies regular files without following symbolic links. It excludes Git administrative data and records an immutable manifest containing every copied file hash plus every coverage gap. Local directories may be non-Git or dirty; the manifest marks their file-by-file copy as non-atomic and records the Git commit and dirty state when available. Remote capture disables prompts, hooks, non-HTTPS transports, redirects, submodule recursion, and Git LFS smudging. Git submodules, LFS pointers, symbolic links, special files, unreadable entries, and files excluded by configured count or byte limits stay explicit coverage gaps.

`inspectPythonCommandInjection` runs the packaged Python AST inspector in isolated interpreter mode over a captured snapshot. It never imports project modules or invokes project commands. Before parsing, it compares the complete on-disk file set, byte lengths, and SHA-256 values with the durable manifest; missing, added, replaced, or linked content fails the inspection. The first implementation emits a static-proof candidate only for a straight-line data flow from `input()`, selected request containers, `sys.argv`, or `os.environ` into `os.system` or a supported `subprocess` API with literal `shell=True`. A `shlex.quote` transformation suppresses the path. The inspector stops a block at branches, loops, exception handling, context managers, or pattern matching rather than infer through a guard it has not modeled. Syntax and decoding failures appear in `skippedFiles`; callers must treat them and snapshot coverage gaps as incomplete coverage.

`inspectCcppMemorySafety` verifies every manifest file while copying it into a disposable analysis tree, runs cppcheck without a shell, and removes that tree after the managed process exits. It retains only error-severity `deallocuse` warnings as use-after-free leads and exact array, buffer, container, negative-index, and object-index checker ids as out-of-bounds leads. Possible or style warnings do not enter this major-only queue. Missing includes, syntax failures, preprocessor failures, and analyzer configuration limits are returned separately in `coverageDiagnostics`. Cppcheck output is a lead, not report-grade evidence: `proposeFinding` still requires a dynamic confirmation or a complete static proof, so an ASan reproduction or a complete manual proof must validate each retained lead.

Callers provide a stable `operationId` for every create or transition. A transition also provides `expectedRevision`; a stale revision fails with `MINING_STALE_REVISION`, while reusing an operation id for different input fails with `MINING_OPERATION_REUSED`. `source-ready` accepts only a persisted snapshot captured from the project's selected source and binds its id to the project for every later state. Successful retries return the project snapshot produced by the first call, even when later operations have advanced the current project.

The lifecycle is `draft` → `acquiring` → `reviewing` → `validating` → `awaiting-machine-review` → `awaiting-signoff` → `completed`. Failure and cancellation are explicit terminal states. Restart recovery changes active work to `interrupted`; only an explicit `resume` transition restores its previous active state. Completion records an independent machine-review id and the authenticated human reviewer id supplied by the calling access layer.

`proposeFinding` admits only `high` or `critical` use-after-free, out-of-bounds, command-injection, and remote denial-of-service findings while the project is validating. Its evidence is either a reproducible dynamic confirmation with artifact references, or a static proof with entry point, dangerous operation, ordered trace, required preconditions, and eliminated alternatives. `reviewFinding` rejects a reviewer run that produced the evidence. `signoffFinding` records the authenticated human decision, and `report` derives a view containing the bound snapshot plus only findings accepted at both review stages; unreviewed and rejected findings contribute only to `omittedFindings`. `renderReport` produces stable Markdown for a human reviewer with source identity, snapshot coverage gaps, evidence details, the independent machine rationale, and the authenticated human rationale.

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
| [`src/journal.ts`](src/journal.ts) | Serialized mutations, idempotency, revision checks, restart recovery, and snapshot manifests |
| [`src/domain.ts`](src/domain.ts) | Versioned durable record schemas |
| [`src/error.ts`](src/error.ts) | Stable failure codes |
| [`src/snapshot.ts`](src/snapshot.ts) | Bounded local copying and inert HTTPS Git checkout |
| [`src/python-command-injection.ts`](src/python-command-injection.ts) | Bounded invocation and validation of the packaged Python AST inspector |
| [`src/cppcheck.ts`](src/cppcheck.ts) | Verified disposable source copies and selected C/C++ memory-safety leads |
| [`src/report.ts`](src/report.ts) | Confirmed-only human-review Markdown projection |
| [`resources/python-command-injection.py`](resources/python-command-injection.py) | Conservative source-to-shell data-flow analysis |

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

- **C/C++ analyzer warnings are leads, not findings.** Cppcheck does not establish exploitability or complete path feasibility. Each retained UAF or out-of-bounds warning needs dynamic confirmation or a complete static proof before submission, and projects with missing includes or parser diagnostics remain explicitly incomplete.
- **C/C++ build configuration remains operator-owned.** Raw tree analysis is the default. Operators may provide safe `cppcheckArguments`, including a project file inside the verified copy, when the source needs compile definitions or include paths; managed XML and exit-code options cannot be overridden.
- **Machine review and human authentication remain external.** Machine review execution, authentication, and signoff UI are not implemented here; trusted callers submit those decisions through the guarded service methods.
- **Python inspection intentionally has a narrow proof language.** It does not infer aliases, interprocedural calls, framework-specific sources, or flows across unmodeled control statements. These paths remain absent from candidates rather than becoming lower-confidence report entries.
- **Evidence completeness is structural.** The service requires every proof field and enforces independent run identities, but it cannot establish that submitted facts or identities are truthful. Sandboxed validators, review workers, and authenticated Remote callers must supply them.
- **The service is not in a default profile or bundle.** Operators must compose it explicitly with storage infrastructure, and no Web interface currently consumes it.
- **Operation receipts are retained with each project.** The current journal does not compact old idempotency records, so projects with many transitions retain those result snapshots.
- **Projects created before snapshot binding remain readable.** Their reports mark the snapshot unavailable instead of inventing source coverage. The legacy `security-analysis` report path remains separate and unchanged.
- **Local capture is not filesystem-atomic.** Each copied file is immutable after capture, but concurrent source edits can produce a manifest assembled across different instants; every local snapshot records this coverage gap.
- **Submodules, LFS objects, and symbolic links are not followed.** The snapshot retains Git LFS pointer text and records these omissions for human review. Limits also produce gaps rather than silent truncation.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
