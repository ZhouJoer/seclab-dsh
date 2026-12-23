# Security workbench

English | [中文](security-workbench.zh.md)

The experimental [security domain](../../packages/experimental/security-analysis/README.md) owns projects, measured assets, check dependencies, explicit Session roles and immutable plan approval. Analysis and environment providers register capabilities; tools and generated Remote methods share the domain controller.

Task-owned module selections resolve to Agent skill scopes and tool admission inside the security plugin. `AnalysisModuleRegistry` owns active discovery and provider-operation associations; `TaskDefinitionRegistry` owns compatible roles, contributed tools and ordered static evidence steps. Committed project and binding changes refresh live scopes; effect disposal removes contributions from active discovery. The controller checks the same selection for observations and plans, including generic provider requests. Fixed `analysis.*` operations declare evidence inputs, which the controller resolves within the caller’s visible asset before artifact reads. Derived results retain input evidence IDs, script hashes, diagnostics and inherited incompleteness in `security-tool-result-v1`.

## Durable records

`MaterialBrowserView` is the read-only `projectMaterial` result: a directory page with a next offset, text with a truncation flag, a raster image URL, or a binary hexadecimal prefix. [Material browser types](../../packages/experimental/security-analysis/src/material-browser-types.ts) define the variants; the [package reference](../../packages/experimental/security-analysis/README.md) owns snapshot scope and read limits.

`MaterialDocument` is the `projectMaterialDocument` result: artifact name, digest and size with bounded text, complete PDF or raster bytes, or a binary prefix. The project and exact manifest member authorize the read. Optional Office conversion reads the immutable artifact through the converter byte limit and cancellation signal; no live filesystem path is accepted.

`WorkbenchConfiguration` is the object returned by `configuration` and `configureWorkspace`. It includes material limits, projects, providers, environments, active module descriptors, active task descriptors and the knowledge interval. Its workspace value is null without a workspace; the attempt limit is absent until configured. The [configuration types](../../packages/experimental/security-analysis/src/workbench-configuration-types.ts) define the browser-safe fields.

`ToolboxDirectory` contains configured environment choices and one measured or explicitly unchecked `ToolboxInventory`. Its `ToolboxTool` entries separate availability, invocation method and optional provider integration. Available Docker tools expose the Host `command` and `prefixArgs`, with the original container executable and arguments in `installation` for configuration persistence. These read-only observations are not project evidence or execution authority; fields are defined in [toolbox types](../../packages/experimental/security-analysis/src/toolbox-types.ts).

`ToolboxEnvironment.platform` identifies the execution platform. Snapshot and project frames of `SecurityActivityFrame` expose task environments, cached checks and offline defaults through `placement` without starting containers. Snapshot and activity frames count distinct invocations per direction in `calls`. `latestStart` tracks new calls and `latestChange` also tracks settlements and evidence links. A `SecurityActivityPage` item includes `requestEnvironmentId` only for a verified invocation with a complete, parseable request.

`ToolboxConfiguration.adapters` contains shared provider/operation declarations, optional installation identities, independent dependencies, supported environment IDs, binding sources and prerequisites. Service adapters need no executable. Health is transient and grants no authority. `configureTool` keeps route edits independent of installation edits; [Provider design](../../packages/experimental/security-analysis/README.md#provider-design) owns resolution, asset reuse and native discovery.

`ctx.securityToolInstallations` owns the shared installation root, immutable plans and durable operations. `ToolInstallationRequest` selects a registered recipe, environment and action; `ToolInstallationPlan` freezes its sources, steps, destination and required confirmations. `ToolInstallationOperation` records progress and verified results, while `ToolInstallationFrame` exposes retained logs with a cursor and gap flag. `ManagedToolInstallation` receipts remain independent of project `SecurityToolPin` selections. The [installation types](../../packages/experimental/security-analysis/src/tool-installation-types.ts) define identities and recovery states; the [ledger schema](../../packages/experimental/security-analysis/src/tool-installation-store.ts) validates versioned home storage.

`GhidraHeadlessCache` identifies an owned analysis project by its hash, completion marker and active lease. The operator API lists caches without creating directories and removes only an owned, unleased project. [Headless provider code](../../packages/experimental/security-analysis/src/ghidra-headless.ts) owns identity checks and cleanup; sample artifacts and saved evidence are independent of these reusable projects.

`DeviceDirectory` contains configured environment choices and a cached or unchecked `DeviceInventory`. Independent prerequisite checks and branded `RadioDeviceId` values describe software, drivers and visible interfaces; observation timestamps distinguish retained data from failed refreshes. These values are transient and do not establish capture permission or radio readiness. See [device types](../../packages/experimental/security-analysis/src/device-types.ts).

[Record schemas](../../packages/experimental/security-analysis/src/workbench/model.ts) define project, asset, check, evidence, finding, plan, execution, delegation and reviewed knowledge values. Each command appends one revision to the storage-domain journal. Artifact bytes are published before references. Session logs retain model-visible tool results; the domain journal owns check and delegation recovery. `SecurityDelegation` records an assigned question, immutable project and asset scope, execution outcome, child report and coordinator disposition. Jobs own live execution; a report's acceptance does not confirm a finding.

The `security_workbench` storage domain writes version 2 and accepts released version 1. Opening version 1 does not rewrite rows; the first successful mutation stamps version 2, after which a version-1 writer refuses the data instead of interpreting it with older rules.

`ToolCatalogSnapshot` holds the resolved tool definitions, collections, packs and import revision. `ToolPackPreview` lists conflicts before an explicit import. `ToolPreferences` contains active-session checked adapter selections, recorded in model context but excluded from project persistence. `ToolPreferenceOptions` lists session-authorized choices without running probes, retains unavailable tools with prerequisite reasons, and limits collection members to configured, checkable adapters. See [tool configuration](../../packages/experimental/security-analysis/README.md) for import, probing and lifecycle semantics.

## Cordis API reference

`EvolutionRun` describes a queued or settled isolated analysis. `EvolutionSource` identifies the observed task and exact Session event or hashed domain record, including excerpt truncation. `EvolutionProposal` combines a functional change, acceptance scenarios, task occurrences and operator-owned progress. `EvolutionReceipt` stores external implementation and test claims; `EvolutionView.revision` checks operator mutations independently of security commands. These browser-safe values are defined in [evolution schemas](../../packages/experimental/security-analysis/src/evolution-model.ts). The `security_evolution` storage domain persists their versioned state without changing Session events or format.

`analyzeImprovements` queues a project request with `operationId` and `expectedRevision`. `improvements` and `followImprovements` return the shared pool; `updateImprovement` accepts a revision-checked `status` or `receipt` action. Reusing an operation identity requires identical input. `exportImprovement` returns the selected coding task and receipt template. Receipt import can mark work modified but cannot mark it verified. These methods require operator Remote access and are not model tools.

`AnalysisScript` describes a bundled analysis script: its stable ID, category, skill, resource paths, dependencies, parameters and example. The read-only catalog requires no project or environment and performs no tool probes; entries grant no execution authority. Fields are defined in [analysis script types](../../packages/experimental/security-analysis/src/analysis-script-types.ts).

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxsecurityexternalweb--securityexternalweb"></a>

### `ctx.securityExternalWeb` — `SecurityExternalWeb`

Optional Host and Docker owner for external HTTP execution and target credentials.

Source: [`packages/experimental/security-analysis/src/external-web-provider.ts`](../../packages/experimental/security-analysis/src/external-web-provider.ts)

<a id="ctxsecuritymining--securitymining"></a>

### `ctx.securityMining` — `SecurityMining`

Cordis service for durable mining project state and guarded mutations.

```ts cordis-catalog
/**
 * Create one fixed-scope full-review project.
 * @param request - Idempotency key, title and source location.
 * @returns the durable draft project.
 */
createProject(request: CreateMiningProjectRequest): Promise<MiningProject>

/**
 * Start immutable source acquisition for one draft project.
 * @param request - Revision guard and operation key.
 * @returns the durable acquiring project.
 */
startAcquisition(request: StartMiningAcquisitionRequest): Promise<MiningProject>

/**
 * Bind one captured immutable snapshot and enter source analysis.
 * @param request - Revision guard, operation key and snapshot identity.
 * @returns the durable reviewing project.
 */
completeAcquisition(request: CompleteMiningAcquisitionRequest): Promise<MiningProject>

/**
 * Finish source analysis and enter finding validation.
 * @param request - Revision guard and operation key.
 * @returns the durable validating project.
 */
completeAnalysis(request: CompleteMiningAnalysisRequest): Promise<MiningProject>

/**
 * Lock validation inputs and create a service-owned durable report.
 * @param request - Revision guard and operation key.
 * @returns the project awaiting machine review.
 */
completeValidation(request: CompleteMiningValidationRequest): Promise<MiningProject>

/**
 * Advance after a durable machine-review batch and every candidate review have settled.
 * @param request - Revision guard, operation key and review batch identity.
 * @returns the project awaiting human signoff.
 */
completeMachineReview(request: CompleteMiningMachineReviewRequest): Promise<MiningProject>

/**
 * Finalize the durable report under an authenticated human identity.
 * @param request - Revision guard, operation key and reviewer identity.
 * @returns the completed project.
 */
completeSignoff(request: CompleteMiningSignoffRequest): Promise<MiningProject>

/**
 * Stop one nonterminal project with a classified failure.
 * @param request - Revision guard, operation key and failure class.
 * @returns the failed project.
 */
failProject(request: FailMiningProjectRequest): Promise<MiningProject>

/**
 * Cancel one nonterminal project.
 * @param request - Revision guard and operation key.
 * @returns the cancelled project.
 */
cancelProject(request: CancelMiningProjectRequest): Promise<MiningProject>

/**
 * Resume the exact active state retained by restart recovery.
 * @param request - Revision guard and operation key.
 * @returns the resumed project.
 */
resumeProject(request: ResumeMiningProjectRequest): Promise<MiningProject>

/**
 * Submit one major finding with sufficient evidence for independent review.
 * @param request - Finding content and dynamic confirmation or complete static proof.
 * @returns the durable finding awaiting machine review.
 */
proposeFinding(request: ProposeMiningFindingRequest): Promise<MiningFinding>

/**
 * Register one fixed-slot extension for the caller's Cordis effect lifetime.
 * @param adapter - Typed extension implementation and schemas.
 * @returns disposer removing exactly this implementation.
 */
registerExtension(adapter: MiningExtensionAdapter): () => void

/**
 * List currently available fixed-slot extensions.
 * @returns detached descriptors in execution order.
 */
extensionCatalog(): MiningExtensionDescriptor[]

/**
 * Execute one exact extension version locked into a project plan.
 * @param request - Project, slot, extension, JSON input, retry link and cancellation.
 * @returns durable completed, failed, blocked or cancelled attempt.
 */
runExtensionStage(request: RunMiningExtensionStageRequest): Promise<MiningStageRun>

/**
 * Read one durable extension attempt.
 * @param id - Stage-run identity.
 * @returns detached attempt, or `undefined` when absent.
 */
stageRun(id: MiningStageRunId): MiningStageRun | undefined

/**
 * List durable extension attempts.
 * @param projectId - Optional owning project.
 * @returns attempts ordered by start time and identity.
 */
stageRuns(projectId?: MiningProjectId): MiningStageRun[]

/**
 * Register one independent machine-review worker for the caller's activation.
 * Callers place this method inside `ctx.effect()` so plugin disposal removes the contribution.
 * @param adapter - Unique review implementation.
 * @returns disposer removing exactly this worker.
 */
registerReviewWorker(adapter: MiningReviewWorkerAdapter): () => void

/**
 * List the currently registered machine-review workers.
 * @returns stable detached descriptors sorted by worker identity.
 */
reviewWorkerCatalog(): MiningReviewWorkerDescriptor[]

/**
 * Review pending findings with the configured service-wide concurrency limit.
 * Batches execute in request order; worker failures settle one task and storage failures interrupt the batch.
 * @param request - Project, worker, optional exact finding order and cancellation.
 * @returns the durable batch with input-order reviewed, failed or cancelled results.
 */
reviewFindings(request: ReviewMiningFindingsRequest): Promise<MiningReviewBatch>

/**
 * Read one durable machine-review batch.
 * @param id - Service-generated batch identity.
 * @returns detached batch record, or `undefined` when absent.
 */
reviewBatch(id: MiningReviewBatchId): MiningReviewBatch | undefined

/**
 * List durable machine-review batches.
 * @param projectId - Optional owning project.
 * @returns batches ordered by start time and identity.
 */
reviewBatches(projectId?: MiningProjectId): MiningReviewBatch[]

/**
 * Read one durable machine-review worker run.
 * @param id - Service-generated worker run identity.
 * @returns detached run record, or `undefined` when absent.
 */
reviewRun(id: MiningMachineRunId): MiningReviewRun | undefined

/**
 * List durable worker runs in one review batch.
 * @param batchId - Optional owning batch.
 * @returns runs ordered by start time and identity.
 */
reviewRuns(batchId?: MiningReviewBatchId): MiningReviewRun[]

/**
 * Record an authenticated human decision after machine acceptance.
 * @param request - Human reviewer identity, decision and rationale.
 * @returns the durable confirmed or rejected finding.
 */
signoffFinding(request: SignoffMiningFindingRequest): Promise<MiningFinding>

/**
 * List every candidate and reviewed finding of one project.
 * @param projectId - Owning project.
 * @returns detached finding snapshots.
 */
findings(projectId: MiningProjectId): MiningFinding[]

/**
 * Read the current durable report generation.
 * @param projectId - Owning project.
 * @returns persisted project stage, exact finding membership and generation basis.
 */
report(projectId: MiningProjectId): MiningReport

/**
 * Read one durable report by service-generated identity.
 * @param id - Report identity.
 * @returns detached report projection, or `undefined` when absent.
 */
reportById(id: MiningReport['id']): MiningReport | undefined

/**
 * Render the current confirmed-only project report for a human security reviewer.
 * @param projectId - Owning project.
 * @returns stable Markdown containing snapshot coverage, evidence, and both review decisions.
 */
renderReport(projectId: MiningProjectId): string

/**
 * Copy one selected local directory or allowed HTTPS Git revision into immutable storage.
 * @param request - Source declaration and optional cancellation signal.
 * @returns persisted content-addressed snapshot manifest.
 */
async captureSnapshot(request: CaptureMiningSnapshotRequest): Promise<MiningSnapshot>

/**
 * Read one captured source snapshot.
 * @param id - Content-addressed snapshot id.
 * @returns the persisted manifest, or `undefined` when absent.
 */
snapshot(id: MiningSnapshotId): MiningSnapshot | undefined

/**
 * Open manifest-checked read access to one captured source snapshot.
 * @param id - Content-addressed snapshot id.
 * @returns a reader for exact manifest paths, or `undefined` when the snapshot is absent.
 * @throws MiningError when retained snapshot content cannot be opened safely.
 */
async snapshotReader(id: MiningSnapshotId): Promise<MiningExtensionSnapshotReader | undefined>

/**
 * Register one source analyzer for the caller's activation.
 * Callers place this method inside `ctx.effect()` so plugin disposal removes the contribution.
 * @param adapter - Unique analyzer implementation using the shared verified-copy runtime.
 * @returns disposer removing exactly this adapter.
 */
registerAnalyzer(adapter: MiningAnalyzerAdapter): () => void

/**
 * List the currently registered source analyzers.
 * @returns stable detached descriptors sorted by analyzer identity.
 */
analyzers(): MiningAnalyzerDescriptor[]

/**
 * Register one dynamic validator for the caller's activation.
 * Callers place this method inside `ctx.effect()` so plugin disposal removes the contribution.
 * @param adapter - Unique validator using the shared verified-copy process runtime.
 * @returns disposer removing exactly this validator.
 */
registerDynamicValidator(adapter: MiningDynamicValidatorAdapter): () => void

/**
 * List the currently registered dynamic validators.
 * @returns stable detached descriptors sorted by validator identity.
 */
dynamicValidators(): MiningDynamicValidatorDescriptor[]

/**
 * Run one dynamic validator as an idempotent durable project attempt.
 * Confirmation becomes report-grade evidence only after adapter work and cleanup settle.
 * @param request - Operation, project, validator, hypothesis, optional retry link and cancellation.
 * @returns completed, failed, cancelled, interrupted or currently running durable record.
 */
runDynamicValidation(request: RunMiningDynamicValidationRequest): Promise<MiningDynamicValidationRun>

/**
 * Read one durable dynamic-validation attempt.
 * @param id - Service-generated run identity.
 * @returns detached run record, or `undefined` when absent.
 */
dynamicValidationRun(id: MiningMachineRunId): MiningDynamicValidationRun | undefined

/**
 * List durable dynamic-validation attempts.
 * @param projectId - Optional owning project.
 * @returns runs ordered by start time and identity.
 */
dynamicValidationRuns(projectId?: MiningProjectId): MiningDynamicValidationRun[]

/**
 * Run one analyzer with an idempotent durable terminal record.
 * Analyzer, timeout, parse and cleanup failures return a `failed` record; cancellation returns `cancelled`.
 * @param request - Operation, project, snapshot, analyzer, optional retry link and cancellation.
 * @returns completed, failed, cancelled, interrupted or currently running record.
 */
runAnalyzer(request: RunMiningAnalyzerRequest): Promise<MiningAnalyzerRun>

/**
 * Read one durable analyzer execution.
 * @param id - Analyzer run identity.
 * @returns detached run record, or `undefined` when absent.
 */
analyzerRun(id: MiningAnalyzerRunId): MiningAnalyzerRun | undefined

/**
 * List durable analyzer executions.
 * @param snapshotId - Optional immutable source identity.
 * @returns records ordered by start time and identity.
 */
analyzerRuns(snapshotId?: MiningSnapshotId): MiningAnalyzerRun[]

/**
 * Inspect one immutable snapshot for evidence-complete Python shell command injection.
 * @param request - Snapshot, evidence producer and optional cancellation.
 * @returns conservative static-proof candidates and parser coverage gaps.
 */
async inspectPythonCommandInjection( request: InspectPythonCommandInjectionRequest, ): Promise<MiningPythonCommandInjectionInspection>

/**
 * Inspect one immutable snapshot for cppcheck UAF and out-of-bounds validation leads.
 * @param request - Snapshot and optional cancellation.
 * @returns major leads that still require report-grade evidence, plus coverage diagnostics.
 */
async inspectCcppMemorySafety(request: InspectCcppMemorySafetyRequest): Promise<MiningCcppMemorySafetyInspection>

/**
 * Read one current project.
 * @param id - Project identifier.
 * @returns the current project, or `undefined` when absent.
 */
project(id: MiningProjectId): MiningProject | undefined

/**
 * List all current projects by creation order.
 * @returns detached project snapshots.
 */
projects(): MiningProject[]
```

Types: [CancelMiningProjectRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [CaptureMiningSnapshotRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [CompleteMiningAcquisitionRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [CompleteMiningAnalysisRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [CompleteMiningMachineReviewRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [CompleteMiningSignoffRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [CompleteMiningValidationRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [CreateMiningProjectRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [FailMiningProjectRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [InspectCcppMemorySafetyRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [InspectPythonCommandInjectionRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningAnalyzerAdapter](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningAnalyzerDescriptor](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningAnalyzerRun](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningAnalyzerRunId](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningCcppMemorySafetyInspection](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningDynamicValidationRun](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningDynamicValidatorAdapter](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningDynamicValidatorDescriptor](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningExtensionAdapter](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningExtensionDescriptor](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningExtensionSnapshotReader](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningFinding](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningMachineRunId](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningProject](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningProjectId](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningPythonCommandInjectionInspection](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningReport](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningReviewBatch](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningReviewBatchId](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningReviewRun](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningReviewWorkerAdapter](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningReviewWorkerDescriptor](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningSnapshot](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningSnapshotId](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningStageRun](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningStageRunId](../../packages/experimental/security-mining/README.md#use-this-package) · [ProposeMiningFindingRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [ResumeMiningProjectRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [ReviewMiningFindingsRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [RunMiningAnalyzerRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [RunMiningDynamicValidationRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [RunMiningExtensionStageRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [SignoffMiningFindingRequest](../../packages/experimental/security-mining/README.md#use-this-package) · [StartMiningAcquisitionRequest](../../packages/experimental/security-mining/README.md#use-this-package)

Source: [`packages/experimental/security-mining/src/index.ts`](../../packages/experimental/security-mining/src/index.ts)

<a id="ctxsecurityminingcontroller--securityminingcontroller"></a>

### `ctx.securityMiningController` — `SecurityMiningController`

Product-level controller that keeps core project state separate from Session ownership.

```ts cordis-catalog
/**
 * Validate source syntax and list the exact implementations available for a new project.
 * @param request - Proposed source and extension activations.
 * @returns normalized source and relevant catalogs.
 */
@Remote('preflight') preflight(request: MiningPreflightRequest): MiningPreflightValue

/**
 * Create or reconcile one project, its dedicated Session, binding record, and initial model objective.
 * @param request - Caller idempotency key and fixed project inputs.
 * @returns the durable binding and draft project.
 */
@Remote('create') async create(request: CreateMiningSessionRequest): Promise<CreateMiningSessionValue>

/**
 * Explicitly attach a dedicated Session to an early v2 project without rewriting the project.
 * @param request - Existing project, objective, Session directory, and retry identity.
 * @returns the durable binding and unchanged project.
 */
@Remote({ resources: { 'mining-project': (request: AdoptMiningSessionRequest) => request.projectId } }) async adopt(request: AdoptMiningSessionRequest): Promise<AdoptMiningSessionValue>

/**
 * Read one Session-owned project without activating another Session.
 * @param request - Dedicated Session identity.
 * @returns current project and durable attempts.
 */
@Remote({ resources: { session: (request: MiningSessionRequest) => request.sessionId } }) project(request: MiningSessionRequest): MiningProjectView

/**
 * Read one project by its own Remote resource identity.
 * @param request - Mining project identity.
 * @returns current project and durable attempts.
 */
@Remote({ resources: { 'mining-project': (request: MiningProjectRequest) => request.projectId } }) projectById(request: MiningProjectRequest): MiningProjectView

/**
 * List visible mining projects without resuming their Agents.
 * @param _request - Reserved future list filters.
 * @returns projects authorized through both Session and mining-project resources.
 */
@Remote('list') list(_request: MiningListRequest): MiningListValue

/**
 * Follow complete visible task-list replacements without resuming their Agents.
 * @param _request - Reserved future list filters.
 * @param signal - browser generation cancellation.
 * @returns opening snapshot followed by replacements after durable mining mutations.
 */
@Remote({ mode: 'stream' }) async *followList(_request: MiningListRequest, signal: AbortSignal): AsyncIterable<MiningListFollowFrame>

/**
 * List early v2 projects that have not received a dedicated Session.
 * @param _request - Reserved future list filters.
 * @returns cold-readable projects authorized by their project resources.
 */
@Remote('unbound') unbound(_request: MiningListRequest): MiningUnboundListValue

/**
 * Follow coalesced project updates for one dedicated Session.
 * @param request - Dedicated Session identity.
 * @param signal - generation cancellation.
 * @returns opening snapshot followed by complete replacement values.
 */
@Remote({ mode: 'stream', resources: { session: (request: MiningSessionRequest) => request.sessionId } }) async *follow(request: MiningSessionRequest, signal: AbortSignal): AsyncIterable<MiningFollowFrame>

/**
 * Apply one model-safe project action selected through its dedicated Session.
 * @param request - Session, operation identity, and typed action.
 * @param signal - caller cancellation for executable work.
 * @returns durable result of the action.
 */
@Remote({ resources: { session: (request: MiningRunRequest) => request.sessionId } }) async run(request: MiningRunRequest, signal: AbortSignal): Promise<MiningRunValue>

/**
 * Cancel one nonterminal project.
 * @param request - Session selection, idempotency key, and revision guard.
 * @returns durable cancelled project.
 */
@Remote({ resources: { session: (request: CancelMiningSessionRequest) => request.sessionId } }) async cancel(request: CancelMiningSessionRequest): Promise<MiningProject>

/**
 * Resume one project whose active phase was interrupted by restart.
 * @param request - Session selection, idempotency key, and revision guard.
 * @returns durable resumed project.
 */
@Remote({ resources: { session: (request: ResumeMiningSessionRequest) => request.sessionId } }) async resume(request: ResumeMiningSessionRequest): Promise<MiningProject>

/**
 * Read findings selected through a dedicated Session.
 * @param request - Session identity.
 * @returns durable findings.
 */
@Remote({ resources: { session: (request: MiningSessionRequest) => request.sessionId } }) findings(request: MiningSessionRequest): readonly import('@deepseek-ai/dsh-security-mining').MiningFinding[]

/**
 * Apply authenticated human decisions and finish the project signoff phase.
 * @param request - Session, revision, idempotency key, and explicit decisions.
 * @returns finalized project and findings.
 */
@Remote({ resources: { session: (request: SignoffMiningSessionRequest) => request.sessionId } }) async signoff(request: SignoffMiningSessionRequest): Promise<SignoffMiningSessionValue>

/**
 * Read the current durable report.
 * @param request - Session identity.
 * @returns current report generation.
 */
@Remote({ resources: { session: (request: MiningSessionRequest) => request.sessionId } }) report(request: MiningSessionRequest): import('@deepseek-ai/dsh-security-mining').MiningReport

/**
 * Resolve one Session binding for model tools.
 * @param sessionId - Calling Agent Session.
 * @returns detached binding.
 */
binding(sessionId: import('@deepseek-ai/dsh-session').SessionId): MiningSessionBinding

/**
 * Resolve the dedicated Session binding for a project-owned Host adapter.
 * @param projectId - Mining project that owns the operation.
 * @returns detached binding to its dedicated Session.
 */
bindingForProject(projectId: MiningProjectId): MiningSessionBinding

/**
 * Build the current project view for model tools.
 * @param sessionId - Calling Agent Session.
 * @returns complete view.
 */
viewForSession(sessionId: import('@deepseek-ai/dsh-session').SessionId): MiningProjectView

/**
 * Apply one model-safe action without exposing a caller-supplied project id.
 * @param sessionId - Calling Agent Session.
 * @param operationId - Stable tool-call-derived idempotency key.
 * @param action - Typed action without human signoff.
 * @param signal - tool cancellation.
 * @returns durable action result.
 */
async runForSession( sessionId: import('@deepseek-ai/dsh-session').SessionId, operationId: MiningSessionOperationId, action: MiningRunAction, signal: AbortSignal, ): Promise<MiningRunValue>
```

Types: [AdoptMiningSessionRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [AdoptMiningSessionValue](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [CancelMiningSessionRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [CreateMiningSessionRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [CreateMiningSessionValue](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningFinding](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningFollowFrame](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningListFollowFrame](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningListRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningListValue](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningPreflightRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningPreflightValue](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningProject](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningProjectId](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningProjectRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningProjectView](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningReport](../../packages/experimental/security-mining/README.md#use-this-package) · [MiningRunAction](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningRunRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningRunValue](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningSessionBinding](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningSessionOperationId](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningSessionRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [MiningUnboundListValue](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [ResumeMiningSessionRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [SessionId](core.md) · [SignoffMiningSessionRequest](../../packages/experimental/security-mining-controller/README.md#use-this-package) · [SignoffMiningSessionValue](../../packages/experimental/security-mining-controller/README.md#use-this-package)

Source: [`packages/experimental/security-mining-controller/src/index.ts`](../../packages/experimental/security-mining-controller/src/index.ts)

<a id="ctxsecuritytoolinstallations--securitytoolinstallations"></a>

### `ctx.securityToolInstallations` — `SecurityToolInstallations`

Installs only immutable confirmed plans; a failed selection commit never erases installed output.

```ts cordis-catalog
/** List implemented installation recipes without probing or changing the Host.
 * @returns explicit platform and environment choices for the operator picker.
 */
@Remote recipes(): ToolInstallationRecipeSummary[]

/** Read the shared installation root and this Host's writer availability.
 * @returns persisted root selection and manager availability.
 */
@Remote async root(): Promise<ToolInstallationRoot>

/** Select the root for future installations; existing receipts and directories remain unchanged.
 * @param directory - explicitly selected absolute Host directory.
 * @param expectedRevision - root revision last displayed to the operator.
 * @returns committed canonical root selection.
 */
@Remote setRoot(directory: string, expectedRevision: number): Promise<ToolInstallationRoot>

/** Resolve a recipe preview without changing selected tools; metadata resolution may use disposable containers and downloads.
 * @param request - registered recipe, environment, action and recipe options.
 * @returns exact immutable commands, sources, destinations and required confirmations.
 */
@Remote async preview(request: ToolInstallationRequest): Promise<ToolInstallationPlan>

/** Start one confirmed stored plan; replaying the same request returns the same operation.
 * @param planId - stored preview identity.
 * @param expectedDigest - digest of the complete preview displayed for confirmation.
 * @param requestId - caller-generated idempotency identity, retained across connection retries.
 * @param confirmations - every explicit exception accepted by the operator.
 * @returns durable operation; follow observes asynchronous progress.
 */
@Remote apply(planId: ToolInstallationPlanId, expectedDigest: string, requestId: string, confirmations: string[]): Promise<ToolInstallationOperation>

/** Read one durable operation, including its retained output and uncertain-outcome diagnosis.
 * @param operationId - operation identity.
 * @returns current durable operation.
 */
@Remote async get(operationId: ToolInstallationOperationId): Promise<ToolInstallationOperation>

/** List shared installations and durable attempts across projects.
 * @returns newest operations first, plus retained installation receipts.
 */
@Remote async list(): Promise<{ operations: ToolInstallationOperation[]; installations: ManagedToolInstallation[] }>

/** Follow committed progress; a disconnected observer never cancels installation.
 * @param operationId - operation identity.
 * @param afterCursor - last observed durable cursor, or zero for retained history.
 * @param signal - observer connection lifetime.
 * @returns snapshots containing retained chunks newer than the requested cursor.
 */
@Remote({ mode: 'stream' }) async *follow(operationId: ToolInstallationOperationId, afterCursor: number, signal: AbortSignal): AsyncIterable<ToolInstallationFrame>

/** Cancel owned execution and wait until its environment lease has been released.
 * @param operationId - active operation identity.
 * @returns settled operation; an atomic selection commit is allowed to finish.
 */
@Remote async cancel(operationId: ToolInstallationOperationId): Promise<ToolInstallationOperation>

/** Inspect an uncertain or unbound attempt without rerunning installation commands.
 * @param operationId - operation requiring reconciliation.
 * @returns durable operation; follow observes the read-only verification and optional CAS commit.
 */
@Remote reconcile(operationId: ToolInstallationOperationId): Promise<ToolInstallationOperation>

/** Preview deletion of one whole DSH-owned generation after checking every recorded project reference.
 * @param installationId - receipt identity for the generation to remove.
 * @returns a confirmed-plan preview covering all receipts sharing that generation.
 */
@Remote async previewRemoval(installationId: ManagedToolInstallationId): Promise<ToolInstallationPlan>

/** Register a project's use of an existing managed tool before publishing its selection.
 * @param pin - selected executable and any launcher dependency paths.
 * @param publish - atomic project configuration commit.
 * @returns the committed selection; pending removals reject adoption before publication.
 */
withExistingSelection<T>(pin: Pick<SecurityToolPin, 'command' | 'prefixArgs'>, publish: () => Promise<T>): Promise<T>

/** Drain admitted requests, cancel execution and release writer ownership after all consumers settle.
 * @returns completion after the shared ledger is closed.
 */
close(): Promise<void>
```

Source: [`packages/experimental/security-analysis/src/tool-installations.ts`](../../packages/experimental/security-analysis/src/tool-installations.ts)

<a id="ctxsecurityworkbench--securityworkbench"></a>

### `ctx.securityWorkbench` — `SecurityWorkbench`

Optional security profile service; default application compositions remain independent.

```ts cordis-catalog
/** Read the current in-memory analysis allowance without advancing it; reload does not reconstruct accounting.
 * @param agent Session owner whose live accounting and task binding are inspected.
 * @returns Exploring, closing once accrued usage reaches the allowance, or finalizing after saving or
 * ending a budget-limited turn. Internal wake-ups retain the closed phase; human input claimed for a new turn
 * resets it before tool assembly.
 */
getAnalysisPhase(agent: Agent): AnalysisPhase

/** Read the coordinator's current run of scheduled reviews without recorded progress.
 * @param agent Live Session owner.
 * @returns Zero without a pending objective or after progress, background work at review time or a reload.
 */
getStalledReviewCount(agent: Agent): number

/** Reserve one text-only delivery continuation for a closed analysis without resetting its research budget.
 * @param agent - Live Session owner whose current user request needs a corrected delivery.
 * @param message - Plugin-authored notice passed unchanged to followup after this method succeeds.
 * @returns True when the notice identity is reserved for one request. False during exploration, for human
 * messages, or after a reservation in this analysis. New human input revokes an unused reservation.
 * Delivery omits tool definitions and denies all tools, including cleanup; it cannot grant another retry.
 */
prepareAnalysisDelivery(agent: Agent, message: UserMessage): boolean

/** Save model-authored progress with coordinator permissions and a committed receipt.
 * @param agent - Session owner on whose behalf the checkpoint is saved.
 * @param checkpoint - Validated progress fields; this never declares task completion.
 * @param operation - Logged call ID for a shortcut or the explicit command identity and revision.
 * @param signal - Caller cancellation, combined with service shutdown.
 * @returns Committed revision and changed record identities; rejected commands save nothing.
 */
async saveAnalysisCheckpoint(agent: Agent, checkpoint: Omit<Extract<SecurityCommand['action'], { kind: 'checkpoint' }>, 'kind' | 'id'>, operation: ToolCallId | Pick<SecurityCommand, 'operationId' | 'expectedRevision'>, signal: AbortSignal): Promise<CommandReceipt>

/** Read engineering suggestions without loading an analysis Agent.
 * @param projectId - optional task filter.
 * @returns the independent improvement revision and visible records. */
@Remote('improvements') async improvements(projectId?: string): Promise<EvolutionView>

/** Queue a revision-checked operator request for idle-time improvement analysis.
 * @param input - operation ID, task and observed improvement revision.
 * @returns the saved request and current suggestions. */
@Remote('analyzeImprovements') async analyzeImprovements(input: string): Promise<EvolutionView>

/** Update or delete a shared suggestion, or save a coding AI's implementation receipt.
 * @param input - revision-checked status, delete or receipt command.
 * @returns current improvement records. */
@Remote('updateImprovement') async updateImprovement(input: string): Promise<EvolutionView>

/** Export a selected source-code improvement for an external coding AI.
 * @param proposalId - operator-selected suggestion.
 * @returns bounded source excerpts and portable implementation files. */
@Remote('exportImprovement') async exportImprovement(proposalId: string): Promise<EvolutionBundle>

/** Follow independent improvement commits without polling.
 * @param signal - authenticated connection lifetime.
 * @returns coalesced current views. */
@Remote({ mode: 'stream' }) async *followImprovements(signal: AbortSignal): AsyncIterable<EvolutionView>

/**
 * Refine and deduplicate the selected project's notes using a logged model Session.
 * @param agent - authenticated coordinating Session.
 * @returns the committed project view after refinement.
 */
@Remote('refineKnowledge') async refineProjectKnowledge(agent: Agent): Promise<WorkbenchView>

/** Update a project from the authenticated project browser.
 * @param projectId - operator-selected project.
 * @param input - revision-checked management request.
 * @returns completion of the requested change.
 */
@Remote('manageProject') async manageProject(projectId: string, input: string): Promise<void>

/** Archive one round and prepare a fresh conversation without sending a prompt.
 * @param agent - authenticated source coordinator.
 * @param input - JSON material choices: replacement paths or null to reuse saved content.
 * @returns the durable destination and retained objective for the composer.
 */
@Remote('restartTask') async restartTask(agent: Agent, input: string): Promise<{ sessionId: SessionId; projectId: string; objective: string }>

/** Attach user-selected materials without granting model access to their live paths.
 * @param agent - authenticated top-level conversation.
 * @param input - material selection and current revision.
 * @returns scope containing immutable imported assets.
 */
@Remote('importMaterials') async importMaterials(agent: Agent, input: string): Promise<WorkbenchView>

/** Follow all task summaries over one disposable subscription.
 * @param signal - connection lifetime.
 * @returns complete lightweight baselines after committed or runtime changes. */
@Remote({ mode: 'stream' }) async *followProjects(signal: AbortSignal): AsyncIterable<SecurityProjectSummary[]>

/** List target authentication descriptions without revealing secret values.
 * @param projectId - owning project.
 * @param targetId - registered external target.
 * @returns configured identities. */
@Remote('httpIdentities') async httpIdentities(projectId: string, targetId: string): Promise<HttpIdentityDescription[]>

/** Save secret input through the authenticated operator connection, outside the journal.
 * @param projectId - owning project.
 * @param targetId - registered external target.
 * @param input - JSON authentication configuration.
 * @returns the new version description, never its values. */
@Remote('configureHttpIdentity') async configureHttpIdentity(projectId: string, targetId: string, input: string): Promise<HttpIdentityDescription>

/** Remove one authentication profile; future execution must prepare a new identity version.
 * @param projectId - owning project.
 * @param targetId - registered external target.
 * @param identityId - profile to remove. */
@Remote('removeHttpIdentity') async removeHttpIdentity(projectId: string, targetId: string, identityId: HttpIdentityId): Promise<void>

/** Read bounded HTTP metadata without loading response bodies.
 * @param projectId - selected project.
 * @param input - JSON filters and pagination offset.
 * @returns linked request history. */
@Remote('httpHistory') async httpHistory(projectId: string, input: string): Promise<HttpHistoryPage>

/** Read one sanitized request or response field by byte window.
 * @param projectId - selected project.
 * @param evidenceId - saved evidence.
 * @param stepId - request step.
 * @param part - request template, headers or body.
 * @param offset - byte offset.
 * @returns bounded field content. */
@Remote('httpExchange') async httpExchange(projectId: string, evidenceId: string, stepId: string, part: 'request' | 'headers' | 'body', offset: number): Promise<HttpExchangePage>

/** Stable deployment identity for DSH-owned container labels.
 * @returns 16 hex characters unique to this workbench data root.
 */
ownerTag(): string

/** Read current definitions without probing installations.
 * @returns the catalog with legacy installation definitions and import revision.
 */
@Remote('toolCatalog') toolCatalog(): ToolCatalogSnapshot

/** Read the bundled script library without selecting a project or probing tools.
 * @returns script parameters, dependencies and installed resource paths.
 */
@Remote('scriptCatalog') scriptCatalog(): AnalysisScript[]

/** Change only a DSH-owned analysis container after an explicit operator action.
 * @param environmentId - selected managed Docker environment.
 * @param action - start or stop the owned container.
 * @returns inventory after the settled lifecycle action.
 */
@Remote('toolboxEnvironment') async toolboxEnvironment(environmentId: string, action: 'start' | 'stop'): Promise<ToolboxDirectory>

/** Inspect or remove a DSH-owned Ghidra cache after analysis releases it.
 * @param environmentId - selected local or managed Docker environment.
 * @param key - optional cache identity to remove; omission only lists entries.
 * @returns current cache entries and their lease states.
 */
@Remote('ghidraCaches') async ghidraCaches(environmentId: string, key?: string): Promise<GhidraHeadlessCache[]>

/** Validate an operator-selected pack without executing its commands.
 * @param input - JSON tool pack.
 * @returns import preview and identity conflicts.
 */
@Remote('previewToolPack') previewToolPack(input: string): ToolPackPreview

/** Register a reviewed pack without installing software or running probes.
 * @param input - JSON tool pack.
 * @param revision - preview revision.
 * @param replace - explicit approval of all displayed conflicts.
 * @returns updated definitions.
 */
@Remote('importToolPack') importToolPack(input: string, revision: string, replace: boolean): ToolCatalogSnapshot

/** Export a shareable pack without local paths or measured results.
 * @param id - registered pack identity.
 * @returns formatted versioned JSON.
 */
@Remote('exportToolPack') exportToolPack(id: string): string

/** List session-specific preference choices without executing installation probes.
 * @param agent - authenticated active session defining the authorized environments.
 * @returns tools with unavailable reasons and collections containing only configured, checkable adapters.
 */
@Remote('toolPreferenceOptions') async toolPreferenceOptions(agent: Agent): Promise<ToolPreferenceOptions>

/** Read or check and update preferred adapters for the authenticated active session without changing execution permissions.
 * @param agent - carrier-resolved session; caller cannot nominate another agent.
 * @param input - optional JSON selection; empty arrays restore automatic discovery.
 * @returns the current selection after checking selected adapters and their installations; failures retain the previous selection.
 */
@Remote('toolPreferences') async toolPreferences(agent: Agent, input?: string): Promise<ToolPreferences>

/** Read cached or unchecked inventory rows for immediate operator display.
 * @param environmentId - selected environment, defaulting to the first local environment.
 * @returns declared installations and observations matching the current configuration.
 */
@Remote('toolboxDirectory') toolboxDirectory(environmentId?: string): ToolboxDirectory

/** Inspect installed tools without starting environments or saving installation choices.
 * @param environmentId - configured environment; omission selects the first local environment.
 * @param toolIds - selected definitions and their dependencies; omitted checks all.
 * @returns environment choices and current optional-tool observations.
 */
@Remote('toolboxInventory') async toolboxInventory(environmentId?: string, toolIds?: string[]): Promise<ToolboxDirectory>

/** Read the last device inspection without touching hardware or selecting a project.
 * @param environmentId - selected environment; omission selects the first local environment.
 * @returns environment choices and unchecked or previously measured interfaces.
 */
@Remote('deviceDirectory') deviceDirectory(environmentId?: string): DeviceDirectory

/** Explicitly inspect Windows prerequisites; enumeration does not validate radio capture.
 * @param environmentId - configured local or managed Docker environment.
 * @returns settled observations; failed inspections leave the previous directory intact.
 */
@Remote('deviceInventory') async deviceInventory(environmentId?: string): Promise<DeviceDirectory>

/** Read editable tool settings independently of a project or conversation.
 * @param environmentId - selected environment.
 * @returns saved values and the revision required for edits.
 */
@Remote('toolboxConfiguration') toolboxConfiguration(environmentId: string): ToolboxConfiguration

/** Probe or save a tool selected by the authenticated operator.
 * @param environmentId - configured local environment.
 * @param input - JSON action, tool ID, executable, argv and observed revision.
 * @returns measured status and committed settings; failed probes never save.
 */
@Remote('configureTool') async configureTool(environmentId: string, input: string): Promise<ToolboxConfigurationResult>

/** Browse files on the Host for an explicit tool-selection gesture.
 * @param environmentId - editable local environment.
 * @param directory - absolute directory; omission opens the environment working directory.
 * @returns bounded file choices; choosing a file does not execute or upload it.
 */
@Remote('toolboxFiles') async toolboxFiles(environmentId: string, directory?: string): Promise<ToolboxFiles>

/** Read a project from the authenticated operator panel.
 * @param projectId - selected project.
 * @returns project records without Session authority. */
@Remote('project') async project(projectId: string): Promise<WorkbenchView>

/** Manage a project laboratory from an explicit operator gesture.
 * @param projectId - owning project.
 * @param action - prepare, start, inspect, stop or reset.
 * @param laboratoryId - existing generation, or empty for prepare.
 * @returns settled project records. */
@Remote('laboratory') async laboratory(projectId: string, action: string, laboratoryId: string): Promise<WorkbenchView>

/** Read a report after reopening its project without a chat Session.
 * @param projectId - owning project.
 * @param reportId - saved report.
 * @param format - Markdown or JSON.
 * @returns complete immutable report text. */
@Remote('report') async report(projectId: string, reportId: string, format: 'markdown' | 'json' | 'findingsMarkdown' | 'recommendationsMarkdown'): Promise<string>

/** Read selected project state for an authenticated Web session.
 * @param agent - carrier-resolved agent.
 * @returns project state. */
@Remote('view') async view(agent: Agent): Promise<WorkbenchView>

/** Follow the project selected by this Session, including selection during a running turn.
 * @param sessionId - authenticated Session identity; reading does not activate an Agent.
 * @param signal - connection lifetime.
 * @returns initial selection and committed selection changes.
 */
@Remote({ mode: 'stream', resources: { session: (sessionId: SessionId) => sessionId } }) async *followSessionView(sessionId: SessionId, signal: AbortSignal): AsyncIterable<WorkbenchView>

/**
 * Apply a user-authored command including approval gestures.
 * @param agent - carrier-resolved agent.
 * @param command - JSON command prepared by the workbench.
 * @returns committed project state.
 */
@Remote('command') async command(agent: Agent, command: string): Promise<WorkbenchView>

/** Follow committed activity and research directions for an authenticated operator.
 * @param projectId - selected project.
 * @param signal - subscription cancellation.
 * @returns baseline and project-scoped activity increments.
 */
@Remote({ mode: 'stream' }) async *followActivity(projectId: string, signal: AbortSignal): AsyncIterable<SecurityActivityFrame>

/** Read committed skill exposure and loads for current and historical task Sessions.
 * @param projectId - existing task selected by the operator.
 * @returns replay-safe usage; missing logs remain visible as unavailable Sessions.
 */
@Remote('skillUsage') async skillUsage(projectId: string): Promise<SecuritySkillUsagePage>

/** Read invocation details within one research direction.
 * @param projectId - selected project.
 * @param checkpointId - direction identity, or empty for unclassified work.
 * @param offset - page position.
 * @param through - initial page cutoff, if continuing.
 * @returns bounded invocation details and continuation.
 */
@Remote('activityDetails') async activityDetails(projectId: string, checkpointId: string, offset: number, through?: number): Promise<SecurityActivityPage>

/**
 * Search material visible to this session.
 * @param agent - carrier-resolved agent.
 * @param query - plain search terms.
 * @param shared - include published local experience.
 * @returns matching committed records and the observed revision.
 */
@Remote('search') async search(agent: Agent, query: string, shared: boolean): Promise<WorkbenchView>

/** Read creation settings without allocating an empty conversation.
 * @param workspaceId - existing native workspace identity.
 * @returns resolved environment choices and deployment budgets. */
@Remote('configurationForWorkspace') async configurationForWorkspace(workspaceId: string): Promise<WorkbenchConfiguration>

/** Save the default environment selection before creating a task.
 * @param workspaceId - existing native workspace identity.
 * @param input - revision-checked workspace settings.
 * @returns resolved settings after the durable write. */
@Remote('configureAnalysisWorkspace') async configureAnalysisWorkspace(workspaceId: string, input: string): Promise<WorkbenchConfiguration>

/** Create an associated task and blank native conversation without sending a message.
 * @param workspaceId - explicitly selected native workspace.
 * @param input - stable operation and Session identities, localized initial title, selected environments
 *   and an optional module selection.
 * @returns durable identities; repeating the same request recovers the existing task. */
@Remote('startAnalysis') async startAnalysis(workspaceId: string, input: string): Promise<{ sessionId: SessionId; projectId: string }>

/** Associate a security-preset conversation before its first operator prompt.
 * @param agent - authenticated conversation; other presets and existing associations are unchanged.
 * @returns completion after the task and fixed workspace defaults are committed; retries reuse the association.
 */
@Remote('prepareAnalysis') async prepareAnalysis(agent: Agent): Promise<void>

/** Save or clear this conversation's startup settings without creating a project or changing its preset.
 * @param agent - authenticated conversation, still awaiting its first association.
 * @param input - JSON revision and complete settings; null settings restores workspace defaults.
 * @returns configuration after the durable save.
 */
@Remote('configureStartup') async configureStartup(agent: Agent, input: string): Promise<WorkbenchConfiguration>

/**
 * List operator-configured environments before project creation.
 * @param agent - authenticated Web session.
 * @returns environment labels, tool identities and registered operations.
 */
@Remote('configuration') async configuration(agent: Agent): Promise<WorkbenchConfiguration>

/**
 * Save resources explicitly selected by a user for future tasks in this workspace.
 * @param agent - authenticated Web session identifying the workspace.
 * @param input - JSON containing environmentIds, maxAttempts, and expectedRevision.
 * @returns refreshed configuration; existing project permissions are unchanged.
 */
@Remote('configureWorkspace') async configureWorkspace(agent: Agent, input: string): Promise<WorkbenchConfiguration>

/**
 * Inspect or manage one configured environment from an operator gesture.
 * @param agent - authenticated Web session.
 * @param environmentId - exact configured world.
 * @param action - explicit lifecycle action.
 * @returns health details or completion metadata.
 */
@Remote('environment') async environment(agent: Agent, environmentId: string, action: 'inspect' | 'start' | 'stop'): Promise<string>

/**
 * Execute an approved plan from the workbench.
 * @param agent - authenticated coordinating session.
 * @param planId - approved plan.
 * @param operationId - stable execution identity.
 * @param revision - state observed before starting.
 * @returns settled project state.
 */
@Remote('execute') async execute(agent: Agent, planId: string, operationId: string, revision: number): Promise<WorkbenchView>

/**
 * Collect bounded static observations through the same authority as model tools.
 * @param agent - authenticated project session.
 * @param input - serialized analysis operation.
 * @returns the committed project view.
 */
@Remote('observe') async observe(agent: Agent, input: string): Promise<WorkbenchView>

/**
 * Preview an artifact belonging to the selected project.
 * @param agent - authenticated session.
 * @param sha256 - content digest.
 * @returns bounded bytes rendered as text.
 */
@Remote('artifact') async artifact(agent: Agent, sha256: string): Promise<string>

/** Read coordinator references without changing project or Session state.
 * @param projectId - existing project identifier.
 * @returns active coordinator IDs, subject to the client's accessible Session directory. */
@Remote('projectSessions') async projectSessions(projectId: string): Promise<SessionId[]>

/** Read project-owned artifact content for the authenticated operator.
 * @param projectId - project whose records establish artifact ownership.
 * @param sha256 - digest of a referenced artifact.
 * @returns digest-verified text with the configured output limit. */
@Remote('projectArtifact') async projectArtifact(projectId: string, sha256: string): Promise<string>

/** Browse saved project materials without changing Session or evidence records.
 * @param projectId - project authorizing the asset read.
 * @param input - serialized asset identity, snapshot path, operation and offset.
 * @returns a directory page or bounded file preview.
 */
@Remote('projectMaterial') async projectMaterial(projectId: string, input: string): Promise<MaterialBrowserView>

/** Preview an exact saved material without resolving a live workspace file.
 * @param projectId - Project authorizing the asset read.
 * @param input - Serialized asset identity and exact snapshot member path.
 * @param signal - Operator request lifetime.
 * @returns Read-only text, image or PDF with the original artifact digest. */
@Remote('projectMaterialDocument') async projectMaterialDocument(projectId: string, input: string, signal: AbortSignal): Promise<MaterialDocument>
```

Types: [Agent](core.md) · [SessionId](core.md) · [ToolCallId](core.md) · [UserMessage](session.md)

Source: [`packages/experimental/security-analysis/src/index.ts`](../../packages/experimental/security-analysis/src/index.ts)

<a id="security-mining-events"></a>

### `security-mining/*` events

<a id="security-miningchanged--parallel"></a>

#### `security-mining/changed` — parallel

A mining project changed through the controller command path.

```ts cordis-catalog
/** A mining project changed through the controller command path.
 * @mode parallel
 * @param sessionId - Dedicated Session whose project changed.
 */
'security-mining/changed'(sessionId: import('@deepseek-ai/dsh-session').SessionId): void
```

Types: [SessionId](core.md)

Source: [`packages/experimental/security-mining-controller/src/index.ts`](../../packages/experimental/security-mining-controller/src/index.ts)

<a id="security-miningmutated--parallel"></a>

#### `security-mining/mutated` — parallel

A serialized mining journal operation committed and live readers should reload their bounded views.

```ts cordis-catalog
/** A serialized mining journal operation committed and live readers should reload their bounded views.
 * @mode parallel
 */
'security-mining/mutated'(): void
```

Source: [`packages/experimental/security-mining/src/index.ts`](../../packages/experimental/security-mining/src/index.ts)
<!-- END GENERATED cordis-surface -->
