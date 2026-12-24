---
description: "捕获不可变源码快照，运行项目锁定的固定槽扩展与已注册验证，并协调由证据准入的安全审查。"
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining

[English](README.md) | 中文

## 概述

从本地目录或允许的 HTTPS Git revision 捕获有界、内容寻址的源码快照。运行保守的静态检查器、项目锁定的固定槽扩展、已注册的动态验证器，以及有界并发的机器复核 worker，同时不放宽证据与人工签核规则。持久保存扩展计划与尝试、分析器运行、动态验证运行、复核批次与运行、问题、分阶段报告和覆盖缺口。当固定快照的全量审查需要源码、工作记录与报告从重启中恢复时，使用本包。运维人员仍负责工具安装、隔离执行提供方、扩展、验证器与复核器实现，以及人工身份认证。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在已路由的 `storageDomain` facility 之后挂载服务，再通过 `ctx.securityMining` 创建和推进项目。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-security-mining'
  config:
    snapshotRoot: /var/lib/dsh/mining-snapshots
    allowedGitHosts:
      - github.com
```

该行等待 `ctx.storageDomain` 与 `ctx.subprocess`。挂载它的组合还必须配置 storage hub、键值后端、`@deepseek-ai/dsh-storage-domain` 和 subprocess provider。`snapshotRoot` 必填且必须为绝对路径。`allowedGitHosts` 默认为空，因此只有运维人员逐个列出允许的 HTTPS hostname 后才启用远程捕获。每个实际调用的 Python、Cppcheck、GCC、Clang 或动态验证器可执行文件都必须已经存在于 subprocess 执行环境中，否则其适配器必须指定已安装的替代项；本包不会下载工具，也不会修改全局可执行程序搜索路径。原生安装通常只需设置 `cppcheckCommand` 或 `clangCommand`。容器启动器使用对应的 `*LauncherArguments`；当诊断给出容器内绝对路径时，把 `cppcheckReportedSourceRoot` 或 `clangReportedSourceRoot` 设置为 `/workspace` 之类的容器源码绝对路径。生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-security-mining)负责记录全部资源、Git 命令、验证输入与复核并发限制。

实验性安全 profile 为 `linux/amd64` 提供 GCC 容器启动配置。它把 Docker Official Image `docker.io/library/gcc` 固定到 OCI index digest `sha256:5c2f83335c97e233c80d2bc754bd5c46b2d9c32f236a765a4ac40a59f216c064`；该选择记录经过测试的 GCC 16.2.0 部署，不表示认证或背书。使用 `docker pull --platform=linux/amd64 docker.io/library/gcc@sha256:5c2f83335c97e233c80d2bc754bd5c46b2d9c32f236a765a4ac40a59f216c064` 预载镜像。运行时使用 `--pull=never`，缺少镜像会直接失败，不会访问 registry。镜像层不得写入系统盘时，应在拉取前配置 Docker 数据目录。profile 的容器启动参数包括关闭网络、只读根文件系统、非 root 执行、移除 capabilities、资源限制，以及短于 Host 命令超时的容器内截止时间。Cppcheck 与 Clang 保持为独立适配器，该 GCC 镜像不提供它们。

每次已注册 C/C++ 分析器运行都会使用 `snapshotRoot` 直属、名为 `.analysis-*` 的经校验一次性目录。受管进程退出后，服务会尝试删除该目录，分析器失败时也一样；无法确认清理完成时会把运行标记为失败。profile 的 Docker 启动器以该一次性目录作为宿主工作目录，因此 `.:/workspace` 只暴露经校验的副本，不会暴露所选仓库或持久快照；可写绑定允许编译器生成临时文件，清理副本时会一并删除。GCC 把 SARIF 写入有界 stderr，Clang 把 SARIF 写入有界 stdout，Cppcheck 把 XML 写入有界 stderr，因此不会留下独立结果文件。归一化线索、覆盖诊断、工具版本、精确命令计划与共享进程限制的 SHA-256 摘要、源码快照身份，以及运行中、已完成、失败、已取消或已中断状态会保存在 `security_mining_v2` storage domain 中。

`captureSnapshot` 复制普通文件且不跟随符号链接。它排除 Git 管理数据，并记录不可变 manifest，其中包含每个已复制文件的哈希以及每个覆盖缺口。本地目录可以不是 Git 仓库，也可以是脏工作区；manifest 会把逐文件复制标记为非原子，并在可用时记录 Git commit 与脏状态。远程捕获会禁用提示、hook、非 HTTPS transport、重定向、submodule 递归和 Git LFS smudge。Git submodule、LFS pointer、符号链接、特殊文件、不可读条目，以及因已配置数量或字节限制而排除的文件都会保留为显式覆盖缺口。

`inspectPythonCommandInjection` 使用隔离解释器模式，在已捕获快照上运行随包提供的 Python AST 分析器。它不会导入项目模块，也不会调用项目命令。解析前，它会把磁盘上的完整文件集合、字节数和 SHA-256 与持久化 manifest 对比；内容缺失、新增、替换或变成链接时检查失败。首版实现仅在直线数据流从 `input()`、选定 request 容器、`sys.argv` 或 `os.environ` 进入 `os.system`，或进入字面量 `shell=True` 的受支持 `subprocess` API 时产生静态证明候选。路径包含 `shlex.quote` 转换时不会产生候选。分析器在分支、循环、异常处理、上下文管理器或模式匹配处停止当前代码块，不会推断尚未建模的 guard。语法与解码失败会进入 `skippedFiles`；调用方必须把这些条目和快照覆盖缺口视为未完整覆盖。

`inspectCcppMemorySafety` 是 Cppcheck 的兼容入口。它只把 error 等级的 `deallocuse` 诊断保留为释放后使用线索，并把确定的数组、缓冲区、容器、负索引、对象索引与指针越界 checker id 保留为越界线索。可能性或 style 警告不会进入这个仅含重大问题的队列。缺失 include、语法失败、预处理失败、分析器配置限制，以及无法绑定到已校验 manifest 的选定诊断会单独返回到 `coverageDiagnostics`。

`runAnalyzer` 为已注册分析器创建幂等的持久化运行。内置 `clang-static-analyzer` 适配器选择 C 与 C++ translation unit，逐个独立分析且不链接，并显式启用 `security.ArrayBound`、`unix.Malloc`、`cplusplus.NewDelete` 与 `cplusplus.InnerPointer`。它解析 SARIF 2.1.0，把 `security.ArrayBound` 保留为越界，并且仅在 checker 消息明确表示释放后使用或解引用时标为释放后使用；同一 checker 的泄漏与 double-free 消息不会误标为 UAF。编译错误、无法映射的轨迹位置、没有可分析 translation unit 和已配置上限都作为覆盖诊断。内置 `gcc-fanalyzer` 适配器只选择 `.c` translation unit，以 `-fanalyzer`、仅编译的 `-c` 和 SARIF 2.1.0 输出调用 GCC，并且只把 `-Wanalyzer-use-after-free` 与 `-Wanalyzer-out-of-bounds` 保留为重大线索。其临时 object 文件只存在于一次性分析副本中。GCC 编译错误、分析复杂度限制、选定诊断位置无法映射、没有可分析的 C translation unit 与 translation-unit 上限都作为覆盖诊断。工具缺失、结构化输出无效、超时、输出截断或清理失败会产生持久化 `failed` 运行，不会形成空的成功结果。`sarif-stderr` 要求 GCC 13 或更高版本。

适配器实现 `MiningAnalyzerAdapter`，只能获得经校验副本、其 manifest、取消信号和共享的无 shell 命令执行器。插件通过 `ctx.effect(() => ctx.securityMining.registerAnalyzer(adapter))` 注册适配器；重复 id 会在注册时失败，插件卸载会只移除自身贡献。`analyzers()` 公开当前语言目录。分析器输出仍只是验证线索，不是报告级证据：`proposeFinding` 仍要求每条保留线索具备可复现动态确认（ASan 可作为一种方式）或完整静态证明。

动态验证器插件实现 `MiningDynamicValidatorAdapter`，并通过 `registerDynamicValidator` 注册。`runDynamicValidation` 要求所属项目与稳定 operation id；它校验新的一次性副本，向适配器提供直接的无 shell 命令执行器及有界标准输入与输出，分别报告退出、信号和超时事实，并在返回前删除副本。服务会在调用适配器前持久化运行中记录，并记录完成、失败、取消或中断结果。已确认结果带有服务标记的机器运行身份，以及可直接交给 `proposeFinding` 的 `MiningDynamicEvidence`；未确认结果会明确表示。通过 `dynamicValidationRun` 或 `dynamicValidationRuns` 查询运行；重试失败、取消或中断的运行时，必须使用新 operation 并指定 `retryOf`。本包默认不提供执行不受信任项目代码的验证器；部署只有在其环境具备所需隔离、审批和持久产物存储时才注册适配器。

复核 worker 插件实现 `MiningReviewWorkerAdapter`，并通过 `registerReviewWorker` 注册。`reviewFindings` 会先持久化服务生成的批次，再选择指定的待复核问题；当 `findingIds` 缺省时，它选择所有等待机器复核的问题，并且最多同时运行 `reviewConcurrency` 个 worker。各批次依次排队，任务结果保持输入顺序，一个 worker 失败只结算自身任务。每次 worker 调用都有持久化运行记录；服务先记录决定，再变更问题，随后记录应用时间。存储提交失败会中断批次，避免依赖工作在不确定状态上继续。失败、取消和重启中断均可通过 `reviewBatch`、`reviewBatches`、`reviewRun` 与 `reviewRuns` 查询。使用相同 operation id 重试已中断或部分应用的批次；服务会复用持久化决定，并在该重试结束前阻止其他批次。

固定阶段插件通过 `defineMiningExtension` 定义，并使用 `registerExtension` 注册。创建项目时会校验显式激活项，并持久化精确 id、版本、依赖、配置摘要、schema、权限声明、限制与拓扑顺序。槽位仅包括 `before-analysis`、`analysis`、`after-analysis`、`before-validation`、`validation`、`after-validation`、`before-review`、`after-review` 与 `after-report`。每个槽位只接纳一种输出族；扩展不能增加生命周期状态，也不能获得核心 finding、机器复核、人工签核或报告权限。`runExtensionStage` 持久化每次已启动尝试，并且只公开已声明的快照读取与直接无 shell 执行能力。缺少项目锁定版本时会生成 `MINING_EXTENSION_UNAVAILABLE` blocked 记录，不会跳过或替换；重试必须显式指定前一次尝试。

固定阶段、动态验证器与复核 worker 注册表默认均为空，仅注册实现不会执行任何操作。显式扩展、验证或复核调用只向所选实现提供文档声明的项目输入与资源。本包不配置远程接收方；把这些输入发送到其他位置的集成必须自行负责目标与运维控制。不注册实现即可关闭相应执行路径，同时不会削弱问题准入或已认证人工签核。

调用方为每次创建、生命周期意图、分析器运行、动态验证运行与复核批次提供稳定的 `operationId`。生命周期方法还要求 `expectedRevision`；过期 revision 以 `MINING_STALE_REVISION` 失败，把一个 operation id 用于不同输入则以 `MINING_OPERATION_REUSED` 失败。调用 `startAcquisition`、`completeAcquisition`、`completeAnalysis`、`completeValidation`、`completeMachineReview`、`completeSignoff`、`failProject`、`cancelProject` 或 `resumeProject`，不要提交自由形式状态转换。报告、批次、运行与机器复核身份均由服务生成；完成方法会验证引用的持久化记录属于同一项目。完全相同的成功重试会返回首次持久化结果，即使后续操作已推进当前项目。

生命周期为 `draft` → `acquiring` → `reviewing` → `validating` → `awaiting-machine-review` → `awaiting-signoff` → `completed`。失败与取消是显式终态。重启恢复把活跃项目与运行中的分析器、验证、复核或扩展阶段记录改为 `interrupted`；只有显式项目恢复与运行重试操作才会继续它们。`completeValidation` 创建持久化报告，其中包含稳定的服务生成 id、内容摘要、纳入与省略的问题 id，以及生成依据。机器复核与签核会更新同一报告记录，不会创建调用方命名的报告。

`proposeFinding` 仅在项目处于验证阶段时接纳 `high` 或 `critical` 的释放后使用、越界、命令注入和远程拒绝服务问题。每个发现、静态证明与动态验证的源码位置都必须是项目不可变快照 manifest 中的精确路径；即使 Agent 能说出某个 Workspace 路径，该路径也不能因此进入持久运行或发现。证据必须是关联同项目已完成验证运行的可复现动态确认，或包含入口点、危险操作、有序轨迹、必要前置条件及已排除替代解释的静态证明。机器决定只能来自已注册 worker 与 `reviewFindings`；服务不接受调用方控制的机器复核 id。`signoffFinding` 记录已认证人工决定。`report` 读取持久化的分阶段报告；`renderReport` 是其纯 Markdown 投影，包含源码身份、覆盖缺口、精确问题集合、证据细节、独立机器复核理由和已认证人工理由。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

该服务是 `security_mining_v2` storage domain 的唯一写入者。域版本 3 会读取已发布的版本 1 与版本 2 行而不改写，并在首次成功变更时标记为版本 3；旧 writer 会拒绝版本 3 medium。journal 串行执行变更，并保存操作指纹与精确结果；预期 revision 防止独立项目操作静默覆盖彼此。持久化记录使用带标签的状态联合，启动过程会在服务可用之前把每条运行中记录转换为已中断记录。捕获、分析、验证、扩展与复核工作共享同一服务生命周期：卸载先取消工作，等待工作与清理结束，再关闭存储。报告是持久化生命周期记录，Markdown 渲染仍是纯投影。

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | `ctx.securityMining` 服务与生命周期 |
| [`src/types.ts`](src/types.ts) | 项目状态、源码、检查项与请求 |
| [`src/journal.ts`](src/journal.ts) | 串行变更、幂等、revision 检查、重启恢复与快照 manifest |
| [`src/domain.ts`](src/domain.ts) | 带版本的持久化记录 schema |
| [`src/error.ts`](src/error.ts) | 稳定失败码 |
| [`src/extension-registry.ts`](src/extension-registry.ts) | 固定槽 descriptor、依赖检查、配置校验与不可变计划解析 |
| [`src/pipeline.ts`](src/pipeline.ts) | 有界的逐扩展执行与已声明能力公开 |
| [`src/stage-run.ts`](src/stage-run.ts) | 槽位输出策略与经校验快照读取 |
| [`src/snapshot.ts`](src/snapshot.ts) | 有界本地复制与惰性 HTTPS Git checkout |
| [`src/python-command-injection.ts`](src/python-command-injection.ts) | 有界调用并验证随包提供的 Python AST 分析器 |
| [`src/execution-runtime.ts`](src/execution-runtime.ts) | 适配器共享的经校验一次性副本与有界无 shell 命令 |
| [`src/analyzer.ts`](src/analyzer.ts) | 可逆分析器注册表与归一化分析器执行 |
| [`src/dynamic-validation.ts`](src/dynamic-validation.ts) | 可逆动态验证器与持久化证据生产 |
| [`src/review-worker.ts`](src/review-worker.ts) | 可逆复核 worker 与顺序稳定的有界并发调度 |
| [`src/analyzer-normalization.ts`](src/analyzer-normalization.ts) | 结构化分析器共享的 manifest 路径映射与重复项移除 |
| [`src/clang-static-analyzer.ts`](src/clang-static-analyzer.ts) | Clang C/C++ 路径敏感分析与重大诊断筛选 |
| [`src/cppcheck.ts`](src/cppcheck.ts) | 选定 C/C++ 内存安全线索的 cppcheck 适配器 |
| [`src/gcc-fanalyzer.ts`](src/gcc-fanalyzer.ts) | 仅面向 C 的 GCC 静态分析适配器与重大警告筛选 |
| [`src/sarif.ts`](src/sarif.ts) | 严格的 SARIF 2.1.0 归一化 |
| [`src/report.ts`](src/report.ts) | 仅含已确认问题的人工评审 Markdown 投影 |
| [`resources/python-command-injection.py`](resources/python-command-injection.py) | 保守的外部输入到 shell 数据流分析 |

在工作区根目录运行 `pnpm exec vitest run packages/experimental/security-mining/tests/pipeline-lifecycle.spec.ts`，执行[扩展生命周期检查](tests/pipeline-lifecycle.spec.ts)。测试通过一个 worker 验证线程退出后才释放并发名额。固定种子的属性测试使用合成任务检查并发、取消和清理。属性测试失败时会输出种子和缩减后的反例。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Storage domain](../../storage/storage-domain/README.zh.md)——项目 journal 使用的路由持久化记录。
- [实验包](../README.zh.md)——本能力的成熟度与组合策略。
- [旧版安全分析](../security-analysis/README.zh.md)——与 mining-v2 分离保留的现有工作台。

-----

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制描述当前包，而不是承诺的后台工作。

- **C/C++ 分析器警告是线索，不是问题结论。** Cppcheck、Clang 与 GCC 都不会建立可利用性或完整路径可行性。每条保留的释放后使用或越界警告都要在提交前获得动态确认或完整静态证明；存在编译、include、解析、路径无法映射或复杂度诊断的项目明确保持为未完整覆盖。
- **C/C++ 构建配置由运维人员负责。** Cppcheck 默认分析原始源码树，Clang 与 GCC 则把每个选定源码文件作为独立 translation unit 分析。运维人员可以通过安全的 `cppcheckArguments`、`clangArguments` 或 `gccArguments` 提供定义与 include 路径；不能覆盖受管证据输出、checker 选择和编译模式选项。compile database 与构建系统接入已经延期。
- **工具安装与执行隔离由部署方负责。** 本包不会自举 Python、Cppcheck、Clang、GCC、Docker、Kali、验证器或复核 worker。命令实际在哪里执行由所选 subprocess provider 决定。只有当执行环境能隔离不受信任项目代码，并且保留验证器返回的每个产物引用时，才注册动态验证器。
- **动态验证重试是显式操作。** 完成、失败、取消与中断的运行记录会持久化且可查询，但服务不会在后台重试。调用方必须提交带 `retryOf` 的新 operation；命令流字节仍不进入持久化运行记录。
- **复核器实现与人工认证仍由外部能力负责。** 本包为已注册机器复核 worker 设定上限并调度它们，但不提供模型复核器、不验证人工身份，也不提供签核 UI。可信集成注册 worker，并通过受保护的服务方法提交已认证的人工决定。
- **Python 检查刻意采用狭窄的证明语言。** 它不推断别名、跨过程调用、框架特有输入源或穿过未建模控制语句的数据流。这些路径不会降级为低置信度报告项，而是保持为无候选状态。
- **证据完整性是结构性的。** 服务要求每个证明字段，并标记独立验证器与复核器运行身份，但无法确定适配器结论或产物引用是否真实。隔离验证器、复核 worker 和已认证 Remote 调用方必须提供它们。
- **该服务未进入默认 profile 或 bundle。** 运维人员必须显式把它与存储基础设施组合，目前没有 Web 界面消费它。
- **操作回执随项目保留。** 当前 journal 不压缩旧的幂等记录，因此含有大量状态转换的项目会保留这些结果快照。
- **已发布的版本 1 与版本 2 行仍可读取。** 服务不会原地改写这些行；只有新项目会锁定版本 3 扩展计划。旧版 `security-analysis` 报告路径保持独立且不变。
- **本地捕获不是文件系统原子操作。** 每个已复制文件在捕获后不可变，但并发源码编辑可能产生由不同时刻内容组成的 manifest；每个本地快照都会记录这个覆盖缺口。
- **不会跟随 submodule、LFS object 与符号链接。** 快照保留 Git LFS pointer 文本，并为人工评审记录这些遗漏。限制也会产生缺口，不会静默截断。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
