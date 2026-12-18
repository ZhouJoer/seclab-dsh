---
description: "捕获不可变源码快照，并创建可从重启恢复、由证据准入的重大安全审查项目。"
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining

[English](README.md) | 中文

## 概述

从本地目录或允许的 HTTPS Git URL 与 revision 捕获有界、内容寻址的源码快照。在不执行项目代码的前提下检查 Python shell 命令流，并收集选定的 C/C++ 内存安全线索。在这些快照上创建持久化全量审查项目，以及经过证据准入的重大安全问题。每次变更都使用幂等键，项目状态转换还使用预期 revision。主报告只包含由动态确认或完整静态证明支持、经独立机器运行接受并由已认证人工身份签核的问题。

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

该行等待 `ctx.storageDomain` 与 `ctx.subprocess`。挂载它的组合还必须配置 storage hub、键值后端、`@deepseek-ai/dsh-storage-domain` 和 subprocess provider。`snapshotRoot` 必填且必须为绝对路径。`allowedGitHosts` 默认为空，因此只有运维人员逐个列出允许的 HTTPS hostname 后才启用远程捕获。Python 与 cppcheck 必须存在于 subprocess 执行环境中，否则对应可执行程序字段必须指定已安装的替代项。生成的[配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-security-mining)负责记录全部资源、Git 命令与分析器限制。

`captureSnapshot` 复制普通文件且不跟随符号链接。它排除 Git 管理数据，并记录不可变 manifest，其中包含每个已复制文件的哈希以及每个覆盖缺口。本地目录可以不是 Git 仓库，也可以是脏工作区；manifest 会把逐文件复制标记为非原子，并在可用时记录 Git commit 与脏状态。远程捕获会禁用提示、hook、非 HTTPS transport、重定向、submodule 递归和 Git LFS smudge。Git submodule、LFS pointer、符号链接、特殊文件、不可读条目，以及因已配置数量或字节限制而排除的文件都会保留为显式覆盖缺口。

`inspectPythonCommandInjection` 使用隔离解释器模式，在已捕获快照上运行随包提供的 Python AST 分析器。它不会导入项目模块，也不会调用项目命令。解析前，它会把磁盘上的完整文件集合、字节数和 SHA-256 与持久化 manifest 对比；内容缺失、新增、替换或变成链接时检查失败。首版实现仅在直线数据流从 `input()`、选定 request 容器、`sys.argv` 或 `os.environ` 进入 `os.system`，或进入字面量 `shell=True` 的受支持 `subprocess` API 时产生静态证明候选。路径包含 `shlex.quote` 转换时不会产生候选。分析器在分支、循环、异常处理、上下文管理器或模式匹配处停止当前代码块，不会推断尚未建模的 guard。语法与解码失败会进入 `skippedFiles`；调用方必须把这些条目和快照覆盖缺口视为未完整覆盖。

`inspectCcppMemorySafety` 在把每个 manifest 文件复制到一次性分析树时校验其内容，不经 shell 运行 cppcheck，并在受管进程退出后删除该分析树。它只把 error 等级的 `deallocuse` 警告保留为释放后使用线索，并把确定的数组、缓冲区、容器、负索引与对象索引 checker id 保留为越界线索。可能性或 style 警告不会进入这个仅含重大问题的队列。缺失 include、语法失败、预处理失败和分析器配置限制单独返回到 `coverageDiagnostics`。Cppcheck 输出只是线索，不是报告级证据：`proposeFinding` 仍要求动态确认或完整静态证明，因此每条保留线索都必须由 ASan 复现或完整人工证明验证。

调用方为每次创建或状态转换提供稳定的 `operationId`。状态转换还要提供 `expectedRevision`；过期 revision 以 `MINING_STALE_REVISION` 失败，把一个 operation id 用于不同输入则以 `MINING_OPERATION_REUSED` 失败。`source-ready` 只接受从项目所选来源捕获的已持久化快照，并把快照 id 绑定到项目的所有后续状态。成功的重试会返回首次调用产生的项目快照，即使后续操作已推进当前项目。

生命周期为 `draft` → `acquiring` → `reviewing` → `validating` → `awaiting-machine-review` → `awaiting-signoff` → `completed`。失败与取消是显式终态。重启恢复把活跃工作改为 `interrupted`；只有显式 `resume` 转换才恢复此前的活跃状态。完成态记录独立机器复核 id，以及调用访问层提供的已认证人工评审人 id。

`proposeFinding` 仅在项目处于验证阶段时接纳 `high` 或 `critical` 的释放后使用、越界、命令注入和远程拒绝服务问题。其证据必须是带产物引用的可复现动态确认，或包含入口点、危险操作、有序轨迹、必要前置条件及已排除替代解释的静态证明。`reviewFinding` 拒绝由证据生产运行自审。`signoffFinding` 记录已认证人工决定，`report` 派生出包含已绑定快照且仅含两个复核阶段均接受问题的视图；未复核和已拒绝问题只计入 `omittedFindings`。`renderReport` 为人工评审生成稳定 Markdown，其中包含源码身份、快照覆盖缺口、证据细节、独立机器复核理由和已认证人工理由。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节——点击展开</summary>

该服务是 `security_mining_v2` storage domain 的唯一写入者。其 journal 串行执行变更，并保存每个操作的指纹与精确项目或问题结果；预期 revision 防止独立项目操作静默覆盖彼此。持久化记录使用带标签的状态联合，启动过程会在服务可用之前把每个活跃项目状态转换为已中断记录。报告从持久化问题派生，不作为第二份事实来源存储。

| 文件 | 职责 |
|---|---|
| [`src/index.ts`](src/index.ts) | `ctx.securityMining` 服务与生命周期 |
| [`src/types.ts`](src/types.ts) | 项目状态、源码、检查项与请求 |
| [`src/journal.ts`](src/journal.ts) | 串行变更、幂等、revision 检查、重启恢复与快照 manifest |
| [`src/domain.ts`](src/domain.ts) | 带版本的持久化记录 schema |
| [`src/error.ts`](src/error.ts) | 稳定失败码 |
| [`src/snapshot.ts`](src/snapshot.ts) | 有界本地复制与惰性 HTTPS Git checkout |
| [`src/python-command-injection.ts`](src/python-command-injection.ts) | 有界调用并验证随包提供的 Python AST 分析器 |
| [`src/cppcheck.ts`](src/cppcheck.ts) | 经校验的一次性源码副本与选定 C/C++ 内存安全线索 |
| [`src/report.ts`](src/report.ts) | 仅含已确认问题的人工评审 Markdown 投影 |
| [`resources/python-command-injection.py`](resources/python-command-injection.py) | 保守的外部输入到 shell 数据流分析 |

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

- **C/C++ 分析器警告是线索，不是问题结论。** Cppcheck 不会建立可利用性或完整路径可行性。每条保留的释放后使用或越界警告都要在提交前获得动态确认或完整静态证明；存在缺失 include 或解析诊断的项目明确保持为未完整覆盖。
- **C/C++ 构建配置由运维人员负责。** 默认分析原始源码树。源码需要编译定义或 include 路径时，运维人员可以提供安全的 `cppcheckArguments`，包括经校验副本内的 project file；不能覆盖受管 XML 与退出码选项。
- **机器复核与人工认证仍由外部能力负责。** 此处尚未实现机器复核运行、认证和签核 UI；可信调用方通过受保护的服务方法提交这些决定。
- **Python 检查刻意采用狭窄的证明语言。** 它不推断别名、跨过程调用、框架特有输入源或穿过未建模控制语句的数据流。这些路径不会降级为低置信度报告项，而是保持为无候选状态。
- **证据完整性是结构性的。** 服务要求每个证明字段并强制使用独立运行身份，但无法确定提交的事实或身份是否真实。沙箱验证器、复核 worker 和已认证 Remote 调用方必须提供这些事实。
- **该服务未进入默认 profile 或 bundle。** 运维人员必须显式把它与存储基础设施组合，目前没有 Web 界面消费它。
- **操作回执随项目保留。** 当前 journal 不压缩旧的幂等记录，因此含有大量状态转换的项目会保留这些结果快照。
- **在快照绑定功能之前创建的项目仍可读取。** 其报告会标记快照不可用，不会虚构源码覆盖情况。旧版 `security-analysis` 报告路径保持独立且不变。
- **本地捕获不是文件系统原子操作。** 每个已复制文件在捕获后不可变，但并发源码编辑可能产生由不同时刻内容组成的 manifest；每个本地快照都会记录这个覆盖缺口。
- **不会跟随 submodule、LFS object 与符号链接。** 快照保留 Git LFS pointer 文本，并为人工评审记录这些遗漏。限制也会产生缺口，不会静默截断。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
