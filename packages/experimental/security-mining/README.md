---
description: "Capture immutable source snapshots, run registered static and dynamic validation, and coordinate evidence-gated security reviews with bounded concurrent machine workers."
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining

English | [中文](README.zh.md)

## Summary

Capture bounded, content-addressed source snapshots from local directories or an allowed HTTPS Git revision. Run conservative static inspectors, registered dynamic validators, and bounded concurrent machine-review workers without weakening the evidence and human-signoff rules. Persist analyzer outcomes, coverage gaps, findings, and review decisions; confirmed dynamic validation becomes durable when submitted as finding evidence. Use this package for a full fixed-snapshot review whose source and review records must survive restart. Operators still own tool installation, isolated execution providers, validator and reviewer implementations, and human authentication.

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

Dynamic-validator plugins implement `MiningDynamicValidatorAdapter` and register through `registerDynamicValidator`. `runDynamicValidation` verifies a new disposable copy, gives the adapter a direct no-shell command executor with bounded standard input and output, reports exit, signal and timeout facts independently, and removes the copy before returning. A confirmed result carries a service-stamped machine-run identity and `MiningDynamicEvidence` ready for `proposeFinding`; a non-confirmation remains explicit. Validation runs are operation-scoped rather than journal records, so only evidence submitted with a finding survives restart. The package supplies no validator that executes untrusted project code by default; deployments register an adapter only with the isolation, approval and durable artifact storage that their environment requires.

Review-worker plugins implement `MiningReviewWorkerAdapter` and register through `registerReviewWorker`. `reviewFindings` selects the requested pending findings, or all findings awaiting machine review when `findingIds` is absent, and runs workers up to `reviewConcurrency`. Batches queue behind one another, task results retain input order, and one worker or commit failure does not starve later tasks. Each successful decision receives a service-stamped identity and commits through the existing idempotent finding journal; failures and cancellations remain visible batch results and do not mutate the finding.

Both extension registries are empty by default, and registration alone executes nothing. An explicit `runDynamicValidation` call gives the selected validator and configured subprocess provider access to a verified source copy, its manifest and the supplied hypothesis. An explicit `reviewFindings` call gives the selected review adapter detached project data, the snapshot manifest and the complete selected finding with its evidence. This package configures no remote recipient; an integration that transmits those inputs must own that destination and its operator control. Leaving the adapters unregistered disables these execution paths without affecting static analysis or direct guarded review decisions.

Callers provide a stable `operationId` for every create or transition. A transition also provides `expectedRevision`; a stale revision fails with `MINING_STALE_REVISION`, while reusing an operation id for different input fails with `MINING_OPERATION_REUSED`. `source-ready` accepts only a persisted snapshot captured from the project's selected source and binds its id to the project for every later state. Successful retries return the project snapshot produced by the first call, even when later operations have advanced the current project.

The lifecycle is `draft` → `acquiring` → `reviewing` → `validating` → `awaiting-machine-review` → `awaiting-signoff` → `completed`. Failure and cancellation are explicit terminal states. Restart recovery changes active work to `interrupted`; only an explicit `resume` transition restores its previous active state. Completion records an independent machine-review id and the authenticated human reviewer id supplied by the calling access layer.

`proposeFinding` admits only `high` or `critical` use-after-free, out-of-bounds, command-injection, and remote denial-of-service findings while the project is validating. Its evidence is either a reproducible dynamic confirmation with artifact references, or a static proof with entry point, dangerous operation, ordered trace, required preconditions, and eliminated alternatives. Direct `reviewFinding` calls and scheduled review workers both reject a reviewer run that produced the evidence. `signoffFinding` records the authenticated human decision, and `report` derives a view containing the bound snapshot plus only findings accepted at both review stages; unreviewed and rejected findings contribute only to `omittedFindings`. `renderReport` produces stable Markdown for a human reviewer with source identity, snapshot coverage gaps, evidence details, the independent machine rationale, and the authenticated human rationale.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The service is the only writer of the `security_mining_v2` storage domain. Its journal serializes mutations and stores each operation fingerprint with the exact project, finding, or analyzer-run result, while expected revisions prevent independent project operations from silently overwriting each other. Persisted records use tagged state unions, and startup converts every active project or analyzer run into an interrupted record before the service becomes available. Dynamic validation owns one verified-copy lifetime; the queued review controller owns bounded concurrent worker calls. Reports are derived from durable findings instead of stored as a second source of truth.

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | `ctx.securityMining` service and lifecycle |
| [`src/types.ts`](src/types.ts) | Project states, sources, checks, and requests |
| [`src/journal.ts`](src/journal.ts) | Serialized mutations, idempotency, revision checks, restart recovery, and snapshot manifests |
| [`src/domain.ts`](src/domain.ts) | Versioned durable record schemas |
| [`src/error.ts`](src/error.ts) | Stable failure codes |
| [`src/snapshot.ts`](src/snapshot.ts) | Bounded local copying and inert HTTPS Git checkout |
| [`src/python-command-injection.ts`](src/python-command-injection.ts) | Bounded invocation and validation of the packaged Python AST inspector |
| [`src/execution-runtime.ts`](src/execution-runtime.ts) | Verified disposable copies and bounded no-shell commands shared by adapters |
| [`src/analyzer.ts`](src/analyzer.ts) | Reversible analyzer registry and normalized analyzer execution |
| [`src/dynamic-validation.ts`](src/dynamic-validation.ts) | Reversible dynamic validators and operation-scoped evidence production |
| [`src/review-worker.ts`](src/review-worker.ts) | Reversible review workers and stable bounded-concurrency dispatch |
| [`src/analyzer-normalization.ts`](src/analyzer-normalization.ts) | Manifest path mapping and duplicate removal shared by structured analyzers |
| [`src/clang-static-analyzer.ts`](src/clang-static-analyzer.ts) | Clang C/C++ path-sensitive analyzer and major-diagnostic selection |
| [`src/cppcheck.ts`](src/cppcheck.ts) | Cppcheck adapter for selected C/C++ memory-safety leads |
| [`src/gcc-fanalyzer.ts`](src/gcc-fanalyzer.ts) | GCC C-only static analyzer adapter and major-warning selection |
| [`src/sarif.ts`](src/sarif.ts) | Strict SARIF 2.1.0 normalization |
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

- **C/C++ analyzer warnings are leads, not findings.** Cppcheck, Clang, and GCC do not establish exploitability or complete path feasibility. Each retained UAF or out-of-bounds warning needs dynamic confirmation or a complete static proof before submission, and projects with compiler, include, parser, unmapped-location, or complexity diagnostics remain explicitly incomplete.
- **C/C++ build configuration remains operator-owned.** Cppcheck analyzes the raw tree by default, while Clang and GCC analyze each selected source file as an independent translation unit. Operators may provide safe `cppcheckArguments`, `clangArguments`, or `gccArguments` for definitions and include paths; managed evidence-output, checker-selection, and compilation-mode options cannot be overridden. Compile-database and build-system ingestion are deferred.
- **Tool installation and execution isolation remain deployment-owned.** This package does not bootstrap Python, Cppcheck, Clang, GCC, Docker, Kali, validators, or review workers. The selected subprocess provider decides where commands execute. Register a dynamic validator only when that execution world isolates untrusted project code and retains every artifact reference it returns.
- **Dynamic validation runs are not durable records.** A successful run becomes restart-safe only after its returned evidence is admitted through `proposeFinding`; non-confirmations, failures and command streams remain in the caller's operation result. The package has no background retry or validation-run query API.
- **Reviewer implementation and human authentication remain external.** The package bounds and schedules registered machine-review workers but does not supply a model reviewer, authenticate humans, or provide signoff UI. Trusted integrations register workers and submit authenticated human decisions through the guarded service methods.
- **Python inspection intentionally has a narrow proof language.** It does not infer aliases, interprocedural calls, framework-specific sources, or flows across unmodeled control statements. These paths remain absent from candidates rather than becoming lower-confidence report entries.
- **Evidence completeness is structural.** The service requires every proof field and stamps independent validator and reviewer run identities, but it cannot establish that adapter conclusions or artifact references are truthful. Isolated validators, review workers, and authenticated Remote callers must supply them.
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
