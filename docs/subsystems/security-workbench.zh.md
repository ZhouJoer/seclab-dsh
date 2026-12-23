# 安全工作台

[English](security-workbench.md) | 中文

实验性[安全领域服务](../../packages/experimental/security-analysis/README.zh.md)管理项目、实测资产、检查依赖、明确的 Session 角色和不可变计划授权。分析与环境 provider 注册能力；工具和生成的 Remote 方法共用领域控制器。

任务持有的模块选择在安全插件内解析为 Agent 技能作用域和工具准入。`AnalysisModuleRegistry` 管理活动发现和 provider 操作关联；`TaskDefinitionRegistry` 管理兼容角色、扩展工具与有序静态证据步骤。项目或绑定提交后刷新活动作用域，effect 卸载会从活动发现中移除贡献。控制器使用同一选择检查观察和计划，包括通用 provider 请求。固定 `analysis.*` 操作声明证据输入，控制器在读取制品前按调用者可见资产解析引用。派生结果以 `security-tool-result-v1` 保留输入证据 ID、脚本摘要、诊断及继承的不完整状态。

## 持久化记录

`MaterialBrowserView` 是 `projectMaterial` 的只读结果：带下一页偏移量的目录列表、带截断标记的文本、位图 URL，或二进制文件的十六进制前缀。[材料浏览类型](../../packages/experimental/security-analysis/src/material-browser-types.ts)定义各个分支；[包参考](../../packages/experimental/security-analysis/README.zh.md)说明快照范围和读取限制。

`MaterialDocument` 是 `projectMaterialDocument` 的结果：制品名称、摘要和大小，以及受限文本、完整 PDF 或光栅图片字节，或二进制前缀。项目和确切的清单成员授权读取。可选 Office 转换通过转换器的字节上限和取消信号读取不可变制品，不接受实时文件系统路径。

`WorkbenchConfiguration` 是 `configuration` 与 `configureWorkspace` 返回的对象，包含材料限制、项目、provider、环境、活动模块描述符、活动任务描述符和经验整理间隔。没有工作区时，其 workspace 值为 null；尝试次数在配置前缺省。[配置类型](../../packages/experimental/security-analysis/src/workbench-configuration-types.ts)定义浏览器可用字段。

`ToolboxDirectory` 包含已配置的环境选项和一份实测或显式未检测的 `ToolboxInventory`。其中的 `ToolboxTool` 条目分别描述可用性、调用方式和可选 provider 集成。可用 Docker 工具提供宿主 `command` 和 `prefixArgs`，并在 `installation` 中保留原始容器可执行文件与参数，供配置持久化使用。这些只读观察不属于项目证据或执行权限；字段定义见[工具箱类型](../../packages/experimental/security-analysis/src/toolbox-types.ts)。

`ToolboxEnvironment.platform` 表示执行平台。`SecurityActivityFrame` 的快照和项目更新通过 `placement` 预览任务环境、最近的检测状态及离线工具默认选择，无需启动容器。快照和活动更新中的 `calls` 按方向统计独立调用，`latestStart` 标记新调用，`latestChange` 还包含完成及证据更新。仅当已验证调用的完整请求可解析时，`SecurityActivityPage` 的对应条目才包含 `requestEnvironmentId`。

`ToolboxConfiguration.adapters` 包含共享 provider 与操作声明、可选安装身份、独立依赖、支持环境 ID、绑定来源和前置条件。服务适配器无需可执行文件。健康状态为临时观测，不授予权限。`configureTool` 将路由修改与安装修改分开；[Provider 设计](../../packages/experimental/security-analysis/README.zh.md#provider-design)维护解析、资产复用和原生发现规则。

`ctx.securityToolInstallations` 管理共享安装目录、不可变计划和持久化操作。`ToolInstallationRequest` 选择已注册配方、环境和动作；`ToolInstallationPlan` 固定来源、步骤、目标目录及必需确认。`ToolInstallationOperation` 记录进度和已验证结果，`ToolInstallationFrame` 通过游标和缺口标志提供保留日志。`ManagedToolInstallation` 回执与项目 `SecurityToolPin` 选择相互独立。[安装类型](../../packages/experimental/security-analysis/src/tool-installation-types.ts)定义身份和恢复状态；[账本 schema](../../packages/experimental/security-analysis/src/tool-installation-store.ts)验证版本化的 home 存储。

`GhidraHeadlessCache` 通过哈希、完成标记和活动租约标识自有分析项目。操作者 API 列出缓存时不创建目录，只移除拥有且无租约的项目。[Headless provider 代码](../../packages/experimental/security-analysis/src/ghidra-headless.ts)负责身份校验和清理；样本制品与已保存证据独立于这些可复用项目。

`DeviceDirectory` 包含已配置的环境选项和缓存或未检测的 `DeviceInventory`。独立前提检查与 branded `RadioDeviceId` 描述软件、驱动及可见接口；观测时间用于区分保留数据和失败的刷新。这些值仅保存在内存中，不代表抓包权限或无线采集就绪。参见[设备类型](../../packages/experimental/security-analysis/src/device-types.ts)。

[记录 schema](../../packages/experimental/security-analysis/src/workbench/model.ts)定义项目、资产、检查、证据、发现、计划、执行、委派和已审核经验。每个命令向 storage-domain 日志追加一个修订，制品字节先于引用发布。Session 日志保留模型可见的工具结果；领域日志负责检查和委派恢复。`SecurityDelegation` 记录分配的问题、固定的项目和资产范围、执行结果、子报告及协调者处理意见。Jobs 管理运行中的执行；采纳报告不代表确认发现。

`security_workbench` 存储域写入版本 2，并接受已发布的版本 1。打开版本 1 不会改写记录；首次成功变更会写入版本 2，此后版本 1 writer 会拒绝这些数据，不会按旧规则解释。

`ToolCatalogSnapshot` 保存解析后的工具定义、集合、工具包与导入修订版本。`ToolPackPreview` 在显式导入前列出冲突。`ToolPreferences` 包含活跃会话的已检查适配器选择，会记录到模型上下文，但不写入项目持久化记录。`ToolPreferenceOptions` 列出会话授权的选择项而不运行检测，保留不可用工具及其前提条件，并将集合成员限定为已配置、可检查的适配器。导入、检测和生命周期语义见[工具配置](../../packages/experimental/security-analysis/README.zh.md)。

## Cordis API 参考

`EvolutionRun` 描述排队或已结束的独立分析。`EvolutionSource` 标识所属任务及准确 Session 事件或带哈希的领域记录，包含摘录截断信息。`EvolutionProposal` 汇总功能改动、验收场景、任务来源和人工进度。`EvolutionReceipt` 保存外部实施及测试声明；`EvolutionView.revision` 独立于安全命令校验人工写操作。这些浏览器可用值定义于[演进 schema](../../packages/experimental/security-analysis/src/evolution-model.ts)。`security_evolution` 存储域保存其版本化状态，不修改 Session 事件或格式。

`analyzeImprovements` 使用 `operationId` 和 `expectedRevision` 提交项目请求。`improvements` 与 `followImprovements` 返回统一改进池；`updateImprovement` 接受校验修订号的 `status` 或 `receipt` 动作。重用操作标识必须提交相同输入。`exportImprovement` 返回选定编码任务与回执模板。导入回执可标记已修改，但不能标记已验证。这些方法需要操作者 Remote 访问，不是模型工具。

`AnalysisScript` 描述内置分析脚本的稳定 ID、分类、技能、资源路径、依赖、参数和示例。只读清单不要求项目或环境，不触发工具检测，也不授予执行权限。字段定义见[分析脚本类型](../../packages/experimental/security-analysis/src/analysis-script-types.ts)。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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

Types: [CancelMiningProjectRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [CaptureMiningSnapshotRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [CompleteMiningAcquisitionRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [CompleteMiningAnalysisRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [CompleteMiningMachineReviewRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [CompleteMiningSignoffRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [CompleteMiningValidationRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [CreateMiningProjectRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [FailMiningProjectRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [InspectCcppMemorySafetyRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [InspectPythonCommandInjectionRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningAnalyzerAdapter](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningAnalyzerDescriptor](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningAnalyzerRun](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningAnalyzerRunId](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningCcppMemorySafetyInspection](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningDynamicValidationRun](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningDynamicValidatorAdapter](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningDynamicValidatorDescriptor](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningExtensionAdapter](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningExtensionDescriptor](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningExtensionSnapshotReader](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningFinding](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningMachineRunId](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningProject](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningProjectId](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningPythonCommandInjectionInspection](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningReport](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningReviewBatch](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningReviewBatchId](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningReviewRun](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningReviewWorkerAdapter](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningReviewWorkerDescriptor](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningSnapshot](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningSnapshotId](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningStageRun](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningStageRunId](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [ProposeMiningFindingRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [ResumeMiningProjectRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [ReviewMiningFindingsRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [RunMiningAnalyzerRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [RunMiningDynamicValidationRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [RunMiningExtensionStageRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [SignoffMiningFindingRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [StartMiningAcquisitionRequest](../../packages/experimental/security-mining/README.zh.md#use-this-package)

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

Types: [AdoptMiningSessionRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [AdoptMiningSessionValue](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [CancelMiningSessionRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [CreateMiningSessionRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [CreateMiningSessionValue](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningFinding](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningFollowFrame](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningListFollowFrame](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningListRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningListValue](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningPreflightRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningPreflightValue](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningProject](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningProjectId](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningProjectRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningProjectView](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningReport](../../packages/experimental/security-mining/README.zh.md#use-this-package) · [MiningRunAction](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningRunRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningRunValue](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningSessionBinding](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningSessionOperationId](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningSessionRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [MiningUnboundListValue](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [ResumeMiningSessionRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [SessionId](core.zh.md) · [SignoffMiningSessionRequest](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package) · [SignoffMiningSessionValue](../../packages/experimental/security-mining-controller/README.zh.md#use-this-package)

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

Types: [Agent](core.zh.md) · [SessionId](core.zh.md) · [ToolCallId](core.zh.md) · [UserMessage](session.zh.md)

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

Types: [SessionId](core.zh.md)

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
