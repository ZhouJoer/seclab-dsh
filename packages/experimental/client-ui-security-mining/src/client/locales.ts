/** Localized mining-v2 creation, lifecycle, review, signoff, and report copy. */
export const NS = 'security-mining'

/** Chinese Mining v2 copy. */
export const zh = {
  title: '漏洞挖掘', productMark: 'Mining v2', subtitle: 'Mining v2 使用不可变源码快照和独立 Session 完成固定复核流程',
  createTitle: '新建挖掘任务', createHint: '源码会先复制为不可变快照；原目录和 Git 仓库不会作为实时分析工作区',
  targetWorkspace: '任务工作区', workspaceUnavailable: '工作区不可用',
  projectTitle: '任务名称', sourceType: '源码类型', localDirectory: '本地目录', gitRevision: 'HTTPS Git',
  sourcePath: '绝对目录路径', sourcePathPlaceholder: '例如 D:\\project\\src', gitUrl: 'Git URL',
  gitUrlPlaceholder: 'https://example.com/repository.git', gitRevisionField: 'Commit、tag 或 branch',
  goal: '目标', goalPlaceholder: '描述要查找的高影响漏洞与授权范围', buildHint: '构建提示（可选）',
  buildHintPlaceholder: '例如构建命令、目标平台或测试入口', scopeNote: '范围说明（可选）',
  scopeNotePlaceholder: '例如优先检查输入解析和权限边界', preflight: '检查源码', preflighting: '正在检查…',
  sourceReady: '源码格式已通过检查', start: '创建并捕获快照', creating: '正在创建…', retry: '重试',
  lockedRetry: '本次创建已锁定输入；重试会复用相同 Session、项目和快照操作',
  successorTitle: '创建 Mining v2 后继任务', successorHint: '仅复制旧任务的名称、目标和源码引用。旧证据、检查、计划、执行与副作用不会迁移；源码将重新预检并捕获快照。',
  successorConfirm: '我确认创建独立的 v2 项目与 Session，并重新捕获源码快照',
  availableAnalyzers: '可用分析器', availableValidators: '可用动态验证器', availableReviewers: '可用复核器',
  none: '无', loading: '正在加载', loadFailed: '无法加载 Mining v2 项目', actionFailed: '操作失败',
  miningTasksTitle: '挖掘任务', miningTasksHint: '任务独立于普通分析项目；这里显示所属 Workspace、当前阶段和持久执行记录。',
  miningListFailed: '无法加载挖掘任务列表', noMiningTasks: '尚无 Mining v2 任务。',
  validationPhase: '证据验证', findingCount: '{count} 个发现', attemptSummary: '{attempts} 条执行记录 · {running} 条运行中',
  openMiningChat: '打开对话', openMiningProject: '查看任务进度',
  refresh: '重新加载', state: '状态', source: '源码', revision: '修订', findings: '发现', attempts: '执行记录',
  acquisition: '捕获源码快照', acquire: '捕获快照', analyzers: '静态分析', runAnalyzer: '运行',
  extensions: '扩展阶段', extensionInput: 'JSON 输入', extensionVersion: '版本 {version}', runExtension: '运行扩展', lifecycle: '生命周期控制',
  completeAnalysis: '完成分析阶段', completeValidation: '完成验证阶段', machineReview: '机器复核',
  runReview: '运行复核', completeMachineReview: '确认机器复核完成', humanSignoff: '人工签核',
  accept: '接受', reject: '拒绝', rationale: '签核理由', submitSignoff: '提交签核',
  cancel: '取消任务', resume: '恢复中断任务', refreshFindings: '刷新发现', loadReport: '读取报告',
  report: '报告', reportDigest: '内容摘要', reportIncluded: '纳入发现', reportOmitted: '未纳入发现',
  noFindings: '尚无发现', noAttempts: '尚无执行记录', validationCatalog: '动态验证由专用 Session 中的模型工具按证据触发',
  noDynamicValidators: '当前没有注册动态验证器。', staticProofValidation: '发现仍可使用完整静态证明进入复核；不能把未运行的动态验证写成已确认。',
  reviewMethodHint: '独立复核使用 Helper 的任务复核设置。在专用 Session 中选择 /review-method model 或 combined 后再运行；local 不会调用模型复核器。',
  runtimePolicy: '创建任务和捕获源码快照不需要 Docker。只有选中的适配器需要其声明的运行环境；安全配置中的 GCC 分析器当前使用隔离 Docker 容器。',
  stageBlocked: '阻塞', stageInterrupted: '中断', stageFailed: '失败', stageRunning: '运行中',
  stageCompleted: '已完成', stageCancelled: '已取消', retryAction: '重试操作',
  stateDraft: '等待快照', stateAcquiring: '正在捕获快照', stateReviewing: '正在分析', stateValidating: '正在验证',
  stateAwaitingMachineReview: '等待机器复核', stateAwaitingSignoff: '等待人工签核', stateCompleted: '已完成',
  stateFailed: '失败', stateCancelled: '已取消', stateInterrupted: '已中断',
  dispositionAwaitingMachineReview: '等待机器复核', dispositionAwaitingHumanSignoff: '等待人工签核',
  dispositionConfirmed: '已确认', dispositionRejected: '已拒绝', invalidJson: '扩展输入必须是有效 JSON',
  signoffIncomplete: '每个待签核发现都需要明确决定和理由', unavailableCatalog: '执行目录尚未加载，可先在专用 Session 中继续分析',
}

/** English Mining v2 copy. */
export const en: Record<keyof typeof zh, string> = {
  title: 'Vulnerability mining', productMark: 'Mining v2', subtitle: 'Mining v2 uses an immutable source snapshot and a dedicated Session with fixed review stages.',
  createTitle: 'New mining task', createHint: 'The source is copied into an immutable snapshot. The original directory or Git repository is never a live analysis workspace.',
  targetWorkspace: 'Task workspace', workspaceUnavailable: 'Workspace unavailable',
  projectTitle: 'Task name', sourceType: 'Source type', localDirectory: 'Local directory', gitRevision: 'HTTPS Git',
  sourcePath: 'Absolute directory path', sourcePathPlaceholder: 'For example D:\\project\\src', gitUrl: 'Git URL',
  gitUrlPlaceholder: 'https://example.com/repository.git', gitRevisionField: 'Commit, tag, or branch',
  goal: 'Goal', goalPlaceholder: 'Describe the authorized scope and high-impact vulnerabilities to find', buildHint: 'Build hint (optional)',
  buildHintPlaceholder: 'For example, build commands, target platform, or test entry point', scopeNote: 'Scope note (optional)',
  scopeNotePlaceholder: 'For example, prioritize input parsing and authorization boundaries', preflight: 'Check source', preflighting: 'Checking…',
  sourceReady: 'The source format passed preflight', start: 'Create and capture snapshot', creating: 'Creating…', retry: 'Retry',
  lockedRetry: 'This creation attempt has locked its input. Retry reuses the same Session, project, and snapshot operation.',
  successorTitle: 'Create a Mining v2 successor', successorHint: 'Only the legacy title, objective, and source reference are copied. Evidence, checks, plans, executions, and side effects are not migrated. The source is preflighted and captured again.',
  successorConfirm: 'I confirm creation of an independent v2 project and Session with a newly captured source snapshot.',
  availableAnalyzers: 'Available analyzers', availableValidators: 'Available dynamic validators', availableReviewers: 'Available reviewers',
  none: 'None', loading: 'Loading', loadFailed: 'Could not load the Mining v2 project', actionFailed: 'The operation failed',
  miningTasksTitle: 'Mining tasks', miningTasksHint: 'Mining tasks are separate from ordinary analysis projects. Their Workspace, lifecycle stage, and durable runs appear here.',
  miningListFailed: 'Could not load the mining task list', noMiningTasks: 'No Mining v2 tasks yet.',
  validationPhase: 'Evidence validation', findingCount: '{count} findings', attemptSummary: '{attempts} runs · {running} running',
  openMiningChat: 'Open chat', openMiningProject: 'View task progress',
  refresh: 'Reload', state: 'State', source: 'Source', revision: 'Revision', findings: 'Findings', attempts: 'Run history',
  acquisition: 'Capture source snapshot', acquire: 'Capture snapshot', analyzers: 'Static analysis', runAnalyzer: 'Run',
  extensions: 'Extension stages', extensionInput: 'JSON input', extensionVersion: 'Version {version}', runExtension: 'Run extension', lifecycle: 'Lifecycle controls',
  completeAnalysis: 'Complete analysis', completeValidation: 'Complete validation', machineReview: 'Machine review',
  runReview: 'Run review', completeMachineReview: 'Complete machine review', humanSignoff: 'Human signoff',
  accept: 'Accept', reject: 'Reject', rationale: 'Signoff rationale', submitSignoff: 'Submit signoff',
  cancel: 'Cancel task', resume: 'Resume interrupted task', refreshFindings: 'Refresh findings', loadReport: 'Load report',
  report: 'Report', reportDigest: 'Content digest', reportIncluded: 'Included findings', reportOmitted: 'Omitted findings',
  noFindings: 'No findings yet', noAttempts: 'No runs yet', validationCatalog: 'Dynamic validation is triggered from the dedicated Session through model tools when evidence is ready.',
  noDynamicValidators: 'No dynamic validator is currently registered.', staticProofValidation: 'A finding may still enter review with a complete static proof. An unrun dynamic check cannot be recorded as confirmation.',
  reviewMethodHint: 'Independent review uses the Helper task-review setting. In the dedicated Session, select /review-method model or combined before running it; local does not call the model reviewer.',
  runtimePolicy: 'Task creation and source snapshot capture do not require Docker. Only a selected adapter needs its declared runtime; the GCC analyzer in the security profile currently uses an isolated Docker container.',
  stageBlocked: 'Blocked', stageInterrupted: 'Interrupted', stageFailed: 'Failed', stageRunning: 'Running',
  stageCompleted: 'Completed', stageCancelled: 'Cancelled', retryAction: 'Retry operation',
  stateDraft: 'Awaiting snapshot', stateAcquiring: 'Capturing snapshot', stateReviewing: 'Analyzing', stateValidating: 'Validating',
  stateAwaitingMachineReview: 'Awaiting machine review', stateAwaitingSignoff: 'Awaiting human signoff', stateCompleted: 'Completed',
  stateFailed: 'Failed', stateCancelled: 'Cancelled', stateInterrupted: 'Interrupted',
  dispositionAwaitingMachineReview: 'Awaiting machine review', dispositionAwaitingHumanSignoff: 'Awaiting human signoff',
  dispositionConfirmed: 'Confirmed', dispositionRejected: 'Rejected', invalidJson: 'Extension input must be valid JSON.',
  signoffIncomplete: 'Every finding awaiting signoff needs an explicit decision and rationale.',
  unavailableCatalog: 'The execution catalog is not loaded yet. Continue analysis in the dedicated Session.',
}

/** Mining-v2 locale key. */
export type MiningLocaleKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    [NS]: MiningLocaleKey
  }
}
