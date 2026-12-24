---
description: "Capture immutable source snapshots, run locked fixed-slot extensions and registered validation, and coordinate evidence-gated security reviews."
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining

English | [中文](README.zh.md)

## Summary

Capture bounded, content-addressed source snapshots from local directories or an allowed HTTPS Git revision. Run conservative static inspectors, project-locked fixed-slot extensions, registered dynamic validators, and bounded concurrent machine-review workers without weakening the evidence and human-signoff rules. Persist extension plans and attempts, analyzer runs, dynamic-validation runs, review batches and runs, findings, staged reports, and coverage gaps. Use this package for a full fixed-snapshot review whose source, work records, and report must survive restart. Operators still own tool installation, isolated execution providers, extension implementations, validators, reviewers, and human authentication.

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

The row waits for `ctx.storageDomain` and `ctx.subprocess`. The composition that mounts it must also configure the storage hub, a key-value backend, `@deepseek-ai/dsh-storage-domain`, and a subprocess provider. `snapshotRoot` is required and absolute. `allowedGitHosts` defaults to empty, so remote capture stays disabled until an operator names each accepted HTTPS hostname. Each invoked Python, Cppcheck, GCC, Clang, or dynamic-validator executable must already be available in the subprocess execution world, or its adapter must name an installed replacement; this package never downloads tools or changes the global executable search path. Native installations normally need only `cppcheckCommand` or `clangCommand`. A container launcher uses the corresponding `*LauncherArguments`; set `cppcheckReportedSourceRoot` or `clangReportedSourceRoot` to the absolute container source path, such as `/workspace`, when diagnostics report container-absolute paths. The generated [configuration catalog](../../../docs/config-catalog.md#deepseek-aidsh-security-mining) owns all resource, Git command, validation-input, and review-concurrency limits.

The experimental security profile supplies a GCC container launcher for `linux/amd64`. It pins the Docker Official Image `docker.io/library/gcc` to OCI index digest `sha256:5c2f83335c97e233c80d2bc754bd5c46b2d9c32f236a765a4ac40a59f216c064`; the selection records a tested GCC 16.2.0 deployment, not certification or endorsement. Preload it with `docker pull --platform=linux/amd64 docker.io/library/gcc@sha256:5c2f83335c97e233c80d2bc754bd5c46b2d9c32f236a765a4ac40a59f216c064`. Runtime uses `--pull=never`, so a missing image fails instead of reaching a registry. Configure Docker's data location before that pull when image layers must stay off the system drive. The profile's container launcher applies no network, a read-only root filesystem, non-root execution, dropped capabilities, bounded resources and an in-container deadline shorter than the Host command deadline. Cppcheck and Clang remain independent adapters and are not supplied by this GCC image.

Each registered C/C++ analyzer run uses a verified disposable directory named `.analysis-*` directly below `snapshotRoot`. The service attempts removal after the managed processes have exited, including on analyzer failure, and marks the run failed when cleanup cannot be confirmed. The profile's Docker launcher runs with that disposable directory as its Host working directory, so `.:/workspace` exposes only the verified copy rather than the selected repository or durable snapshot; the writable bind permits compiler temporaries, and cleanup removes them with the copy. GCC emits SARIF to bounded stderr, Clang emits SARIF to bounded stdout, and Cppcheck emits XML to bounded stderr, so no standalone result file remains. Normalized leads, coverage diagnostics, tool version, a SHA-256 digest of the exact command plan and shared process limits, source snapshot identity, and the running, completed, failed, cancelled, or interrupted state are retained in the `security_mining_v2` storage domain.

`captureSnapshot` copies regular files without following symbolic links. It excludes Git administrative data and records an immutable manifest containing every copied file hash plus every coverage gap. Local directories may be non-Git or dirty; the manifest marks their file-by-file copy as non-atomic and records the Git commit and dirty state when available. Remote capture disables prompts, hooks, non-HTTPS transports, redirects, submodule recursion, and Git LFS smudging. Git submodules, LFS pointers, symbolic links, special files, unreadable entries, and files excluded by configured count or byte limits stay explicit coverage gaps.

`inspectPythonCommandInjection` runs the packaged Python AST inspector in isolated interpreter mode over a captured snapshot. It never imports project modules or invokes project commands. Before parsing, it compares the complete on-disk file set, byte lengths, and SHA-256 values with the durable manifest; missing, added, replaced, or linked content fails the inspection. The first implementation emits a static-proof candidate only for a straight-line data flow from `input()`, selected request containers, `sys.argv`, or `os.environ` into `os.system` or a supported `subprocess` API with literal `shell=True`. A `shlex.quote` transformation suppresses the path. The inspector stops a block at branches, loops, exception handling, context managers, or pattern matching rather than infer through a guard it has not modeled. Syntax and decoding failures appear in `skippedFiles`; callers must treat them and snapshot coverage gaps as incomplete coverage.

`inspectCcppMemorySafety` is the compatibility entry point for Cppcheck. It retains only error-severity `deallocuse` diagnostics as use-after-free leads and exact array, buffer, container, negative-index, object-index, and pointer-out-of-bounds checker ids as out-of-bounds leads. Possible or style warnings do not enter this major-only queue. Missing includes, syntax failures, preprocessor failures, analyzer configuration limits, and selected diagnostics whose locations cannot be tied to the verified manifest are returned separately in `coverageDiagnostics`.

`runAnalyzer` creates an idempotent durable execution for a registered analyzer. The built-in `clang-static-analyzer` adapter selects C and C++ translation units, runs them independently without linking, and explicitly enables `security.ArrayBound`, `unix.Malloc`, `cplusplus.NewDelete`, and `cplusplus.InnerPointer`. It consumes SARIF 2.1.0 and retains `security.ArrayBound` as out-of-bounds plus only checker messages that identify use or dereference after release as use-after-free; leak and double-free messages from a shared checker do not receive the UAF label. Compiler errors, unmapped trace locations, no eligible translation units, and the configured translation-unit limit remain coverage diagnostics. The built-in `gcc-fanalyzer` adapter selects only `.c` translation units, invokes GCC with `-fanalyzer`, compile-only `-c`, and SARIF 2.1.0 output, and retains only `-Wanalyzer-use-after-free` and `-Wanalyzer-out-of-bounds` as major leads. Its temporary object stays inside the disposable analysis copy. GCC compiler errors, analyzer complexity limits, unmapped selected locations, no eligible C translation units, and the translation-unit limit remain coverage diagnostics. Missing tools, invalid structured output, timeouts, output truncation, and cleanup failures produce a durable `failed` run instead of an empty successful result. GCC 13 or newer is required for `sarif-stderr` support.

Adapters implement `MiningAnalyzerAdapter` and receive only the verified copy, its manifest, cancellation, and the shared no-shell command executor. Plugins register them through `ctx.effect(() => ctx.securityMining.registerAnalyzer(adapter))`; duplicate ids fail at registration, and plugin disposal removes exactly its contribution. `analyzers()` exposes the current language catalog. Analyzer output remains a validation lead, not report-grade evidence: `proposeFinding` still requires reproducible dynamic confirmation, for which ASan is one option, or a complete static proof for each retained lead.

Dynamic-validator plugins implement `MiningDynamicValidatorAdapter` and register through `registerDynamicValidator`. `runDynamicValidation` requires the owning project and a stable operation id, verifies a new disposable copy, gives the adapter a direct no-shell command executor with bounded standard input and output, reports exit, signal and timeout facts independently, and removes the copy before returning. The service persists the running record before invoking the adapter and records completed, failed, cancelled, or interrupted outcomes. A confirmed result carries a service-stamped machine-run identity and `MiningDynamicEvidence` ready for `proposeFinding`; a non-confirmation remains explicit. Query runs through `dynamicValidationRun` or `dynamicValidationRuns`, and retry a failed, cancelled, or interrupted run only with a new operation naming `retryOf`. The package supplies no validator that executes untrusted project code by default; deployments register an adapter only with the isolation, approval and durable artifact storage that their environment requires.

Review-worker plugins implement `MiningReviewWorkerAdapter` and register through `registerReviewWorker`. `reviewFindings` persists a service-generated batch before selecting the requested pending findings, or all findings awaiting machine review when `findingIds` is absent, and runs workers up to `reviewConcurrency`. Batches queue behind one another, task results retain input order, and one worker failure settles only that task. Every worker invocation has a durable run; its decision is recorded before the finding mutation, and the applied timestamp is recorded afterward. A storage commit failure interrupts the batch so dependent work does not continue from uncertain state. Failures, cancellation, and restart interruption remain queryable through `reviewBatch`, `reviewBatches`, `reviewRun`, and `reviewRuns`. Retry an interrupted or partially applied batch with the same operation id; the service reuses durable decisions and blocks a different batch until that retry settles.

Fixed-stage plugins use `defineMiningExtension` and register through `registerExtension`. Project creation validates explicit activations and persists their exact ids, versions, dependencies, config digests, schemas, authority declarations, limits, and topological order. The only slots are `before-analysis`, `analysis`, `after-analysis`, `before-validation`, `validation`, `after-validation`, `before-review`, `after-review`, and `after-report`. Each slot admits one output family; an extension cannot add lifecycle states or supply core finding, machine-review, human-signoff, or report authority. `runExtensionStage` persists every started attempt and exposes only declared snapshot reading and direct no-shell execution. Missing locked versions become `MINING_EXTENSION_UNAVAILABLE` blocked records instead of being skipped or replaced, and retries name the prior attempt explicitly.

The fixed-stage, dynamic-validator, and review-worker registries are empty by default, and registration alone executes nothing. An explicit extension, validation, or review call gives only the selected implementation its documented project input and declared resources. This package configures no remote recipient; an integration that transmits those inputs must own that destination and its operator control. Leaving implementations unregistered disables those execution paths without weakening finding admission or authenticated human signoff.

Callers provide a stable `operationId` for every create, lifecycle intent, analyzer run, dynamic-validation run, and review batch. Lifecycle methods also require `expectedRevision`; a stale revision fails with `MINING_STALE_REVISION`, while reusing an operation id for different input fails with `MINING_OPERATION_REUSED`. Call `startAcquisition`, `completeAcquisition`, `completeAnalysis`, `completeValidation`, `completeMachineReview`, `completeSignoff`, `failProject`, `cancelProject`, or `resumeProject` instead of submitting a free-form transition. Report, batch, run, and machine-review identities are generated by the service, and completion methods validate that referenced durable records belong to the same project. Successful exact retries return the first durable result, even when later operations have advanced the current project.

The lifecycle is `draft` → `acquiring` → `reviewing` → `validating` → `awaiting-machine-review` → `awaiting-signoff` → `completed`. Failure and cancellation are explicit terminal states. Restart recovery changes active projects and running analyzer, validation, review, or extension-stage records to `interrupted`; only explicit project resume and run retry operations continue them. `completeValidation` creates a durable report with a stable service-generated id, content digest, included and omitted finding ids, and generation basis. Machine review and signoff update that same report record instead of creating caller-named reports.

`proposeFinding` admits only `high` or `critical` use-after-free, out-of-bounds, command-injection, and remote denial-of-service findings while the project is validating. Every finding, static-proof, and dynamic-validation source location must be an exact path in the project's immutable snapshot manifest; a Workspace path cannot enter a durable run or finding merely because the Agent can name it. Evidence is either a reproducible dynamic confirmation linked to a completed same-project validation run, or a static proof with entry point, dangerous operation, ordered trace, required preconditions, and eliminated alternatives. Machine decisions enter only through registered workers and `reviewFindings`; direct caller-controlled machine-review ids are not accepted. `signoffFinding` records the authenticated human decision. `report` reads the durable staged report, and `renderReport` is its pure Markdown projection with source identity, coverage gaps, exact finding membership, evidence details, independent machine rationale, and authenticated human rationale.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The service is the only writer of the `security_mining_v2` storage domain. Domain version 3 reads released version-1 and version-2 rows without rewriting them, then stamps version 3 on the first successful mutation; older writers refuse a version-3 medium. The journal serializes mutations and stores operation fingerprints with exact results, while expected revisions prevent independent project operations from silently overwriting each other. Persisted records use tagged state unions, and startup converts every running record into an interrupted record before the service becomes available. Capture, analysis, validation, extension, and review work share one service lifetime: disposal cancels work, waits for work and cleanup, then closes storage. Reports are durable lifecycle records and Markdown rendering remains a pure projection.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `ctx.securityMining` service and lifecycle |
| [`src/types.ts`](src/types.ts) | Project states, sources, checks, and requests |
| [`src/journal.ts`](src/journal.ts) | Serialized mutations, idempotency, revision checks, restart recovery, and snapshot manifests |
| [`src/domain.ts`](src/domain.ts) | Versioned durable record schemas |
| [`src/error.ts`](src/error.ts) | Stable failure codes |
| [`src/extension-registry.ts`](src/extension-registry.ts) | Fixed-slot descriptors, dependency checks, config validation, and immutable plan resolution |
| [`src/pipeline.ts`](src/pipeline.ts) | Bounded per-extension execution and declared capability exposure |
| [`src/stage-run.ts`](src/stage-run.ts) | Slot output policy and verified snapshot reads |
| [`src/snapshot.ts`](src/snapshot.ts) | Bounded local copying and inert HTTPS Git checkout |
| [`src/python-command-injection.ts`](src/python-command-injection.ts) | Bounded invocation and validation of the packaged Python AST inspector |
| [`src/execution-runtime.ts`](src/execution-runtime.ts) | Verified disposable copies and bounded no-shell commands shared by adapters |
| [`src/analyzer.ts`](src/analyzer.ts) | Reversible analyzer registry and normalized analyzer execution |
| [`src/dynamic-validation.ts`](src/dynamic-validation.ts) | Reversible dynamic validators and durable evidence production |
| [`src/review-worker.ts`](src/review-worker.ts) | Reversible review workers and stable bounded-concurrency dispatch |
| [`src/analyzer-normalization.ts`](src/analyzer-normalization.ts) | Manifest path mapping and duplicate removal shared by structured analyzers |
| [`src/clang-static-analyzer.ts`](src/clang-static-analyzer.ts) | Clang C/C++ path-sensitive analyzer and major-diagnostic selection |
| [`src/cppcheck.ts`](src/cppcheck.ts) | Cppcheck adapter for selected C/C++ memory-safety leads |
| [`src/gcc-fanalyzer.ts`](src/gcc-fanalyzer.ts) | GCC C-only static analyzer adapter and major-warning selection |
| [`src/sarif.ts`](src/sarif.ts) | Strict SARIF 2.1.0 normalization |
| [`src/report.ts`](src/report.ts) | Confirmed-only human-review Markdown projection |
| [`resources/python-command-injection.py`](resources/python-command-injection.py) | Conservative source-to-shell data-flow analysis |

Run the [extension lifecycle checks](tests/pipeline-lifecycle.spec.ts) from the workspace root with `pnpm exec vitest run packages/experimental/security-mining/tests/pipeline-lifecycle.spec.ts`. A test worker checks that an execution permit stays held until the worker exits. The fixed-seed property test checks concurrency, cancellation, and cleanup with synthetic attempts. A property failure reports the seed and the shrunk counterexample.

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

- **C/C++ analyzer warnings are leads, not findings.** Cppcheck, Clang, and GCC do not establish exploitability or complete path feasibility. Each retained UAF or out-of-bounds warning needs dynamic confirmation or a complete static proof before submission, and projects with compiler, include, parser, unmapped-location, or complexity diagnostics remain explicitly incomplete.
- **C/C++ build configuration remains operator-owned.** Cppcheck analyzes the raw tree by default, while Clang and GCC analyze each selected source file as an independent translation unit. Operators may provide safe `cppcheckArguments`, `clangArguments`, or `gccArguments` for definitions and include paths; managed evidence-output, checker-selection, and compilation-mode options cannot be overridden. Compile-database and build-system ingestion are deferred.
- **Tool installation and execution isolation remain deployment-owned.** This package does not bootstrap Python, Cppcheck, Clang, GCC, Docker, Kali, validators, or review workers. The selected subprocess provider decides where commands execute. Register a dynamic validator only when that execution world isolates untrusted project code and retains every artifact reference it returns.
- **Dynamic validation retries are explicit.** Completed, failed, cancelled, and interrupted run records are durable and queryable, but the service does not retry them in the background. A caller must submit a new operation with `retryOf`, and command-stream bytes remain outside the durable run record.
- **Reviewer implementation and human authentication remain external.** The package bounds and schedules registered machine-review workers but does not supply a model reviewer, authenticate humans, or provide signoff UI. Trusted integrations register workers and submit authenticated human decisions through the guarded service methods.
- **Python inspection intentionally has a narrow proof language.** It does not infer aliases, interprocedural calls, framework-specific sources, or flows across unmodeled control statements. These paths remain absent from candidates rather than becoming lower-confidence report entries.
- **Evidence completeness is structural.** The service requires every proof field and stamps independent validator and reviewer run identities, but it cannot establish that adapter conclusions or artifact references are truthful. Isolated validators, review workers, and authenticated Remote callers must supply them.
- **The service is not in a default profile or bundle.** Operators must compose it explicitly with storage infrastructure, and no Web interface currently consumes it.
- **Operation receipts are retained with each project.** The current journal does not compact old idempotency records, so projects with many transitions retain those result snapshots.
- **Released version-1 and version-2 rows remain readable.** The service does not rewrite them in place; only new projects lock version-3 extension plans. The legacy `security-analysis` report path remains separate and unchanged.
- **Local capture is not filesystem-atomic.** Each copied file is immutable after capture, but concurrent source edits can produce a manifest assembled across different instants; every local snapshot records this coverage gap.
- **Submodules, LFS objects, and symbolic links are not followed.** The snapshot retains Git LFS pointer text and records these omissions for human review. Limits also produce gaps rather than silent truncation.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

None.

</details>
