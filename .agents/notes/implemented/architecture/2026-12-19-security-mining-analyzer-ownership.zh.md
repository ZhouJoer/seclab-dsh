# Agent Note: Security mining 统一负责分析器执行，并把工具输出保留为线索

Status: implemented

[English](2026-12-19-security-mining-analyzer-ownership.md) | 中文

## Problem

security-mining 流程使用多种静态工具审查不受信任的开源项目快照。各工具需要不同参数与结果解析，但源码完整性、进程终止、输出限制、清理、运行身份和证据准入必须保持一致。如果每个集成都自行负责这些事项，工具缺失、超时、结果截断或清理失败就容易被错误报告为“未发现问题”。

工具警告与报告问题的地位也不同。Cppcheck 与编译器分析可以定位值得验证的释放后使用和越界路径，但不能确定可达性、可利用性或完整路径可行性。主报告要求动态确认或完整静态证明，还要求独立机器复核与人工签核。

执行环境是独立的部署决定。隐式下载工具、修改 Host 可执行程序搜索路径，或选择滚动更新的 Kali 环境，会让相同快照的两次运行依赖未记录的可变状态。

## Decision

`@deepseek-ai/dsh-security-mining` 负责可逆分析器注册表，以及每个已注册分析器运行的完整生命周期。

- `MiningAnalyzerAdapter` 声明 id、标题、支持的源码语言和 `inspect` 实现。插件通过 `ctx.effect(() => ctx.securityMining.registerAnalyzer(adapter))` 提供适配器；重复 id 会失败，释放只移除匹配的注册。
- 核心 runner 校验每个 manifest 文件，并在 `snapshotRoot` 下创建一次性 `.analysis-*` 目录。适配器获得该目录、分离的 manifest 条目、取消信号和无 shell 命令执行器。执行器负责解析可执行程序、deadline、有界 stdout 与 stderr、终止观察和清理。
- runner 为每条线索与覆盖诊断标记已注册分析器 id。已完成结果记录工具报告的版本，以及精确命令计划和共享输出与进程清理限制的 SHA-256 摘要。
- `runAnalyzer` 在 `security_mining_v2` 的 `analyzer_runs` 表中创建幂等记录。运行中工作会变成 `completed`、`failed` 或 `cancelled`；启动时会把上一个进程遗留的运行中记录改为 `interrupted`。工具解析、结果解析、超时、截断、进程观察或清理失败都不会变成空的已完成结果。
- 工具由部署方负责。本包在已挂载 subprocess provider 中解析已配置命令，绝不安装 Python、Cppcheck、Clang、GCC、Docker 或 Kali。provider 决定执行环境。
- 静态分析器结果保持为验证线索。在另一次运行提供动态确认或完整静态证明前，它们不能进入 `proposeFinding`；既有独立机器复核和已认证人工签核规则继续适用。

首批已注册实现包括面向 C 与 C++ 的 Cppcheck 和 Clang Static Analyzer，以及面向 C 的 GCC `-fanalyzer`。Cppcheck 为一个经校验源码树输出 XML；适配器只保留 checker id 精确匹配且为 error 等级的释放后使用与越界诊断。Clang 单独分析每个选定 translation unit 且不链接，显式启用受管的重大内存安全 checker，从 stdout 读取 SARIF 2.1.0，并区分同一 checker 产生的 UAF、泄漏与 double-free 消息。GCC 单独编译每个 `.c` translation unit 且不链接，从 stderr 读取 SARIF 2.1.0，并且只把 `-Wanalyzer-use-after-free` 与 `-Wanalyzer-out-of-bounds` 保留为重大线索。临时编译产物只存在于一次性分析副本中。编译错误、缺失 include、分析复杂度限制、选定诊断位置无法映射、没有可分析的 translation unit 和已配置 translation-unit 上限保持为覆盖诊断。所有适配器都不会运行项目构建脚本或链接目标程序。

## Alternatives considered

**让每个适配器自行复制源码并运行 subprocess。** 不采用，因为工具之间的完整性检查、取消、输出截断、进程清理和失败分类会出现分歧。共享 runner 负责这些安全与生命周期义务。

**把缺失工具下载到快照存储。** 不采用，因为网络访问与可变软件包仓库会在没有显式操作的情况下成为审计的一部分。工具安装需要独立的固定版本与校验设施，不属于不可变源码存储。

**把 Kali 作为隐式验证环境。** 不采用，因为滚动镜像不能标识一次运行实际使用的编译器与分析器字节。部署方可以显式选择容器化 subprocess provider；mining 包不会代为选择。

**在首批编译器适配器中运行项目构建系统或导入 compile database。** 首版不采用，因为构建脚本会执行项目代码，而 compile-database 路径需要独立校验。Clang 与 GCC 分析独立 translation unit，缺失定义或 include 会保持为可见覆盖诊断。

**把高置信度分析器警告直接提升为主报告问题。** 不采用，因为工具置信度不是证据规则。报告继续要求动态确认或完整静态证明，以及两项复核决定。

## Consequences

- 新分析器复用同一套快照、subprocess、清理和持久化运行实现；工具特有代码负责选择文件、参数、规则和归一化。
- 运维人员在本包外安装并固定工具版本。工具缺失或不兼容会产生持久化失败运行；更改工具配置后要使用新的 operation id 执行新运行。
- Clang 与 GCC 首版不消费构建系统或 compile database，因此可能遗漏项目特有路径。覆盖诊断防止这一限制被表述为完整覆盖。
- 运行期间，一次性源码副本会占用 `snapshotRoot` 下的空间。进程结束后会删除副本；无法确认删除完成会使运行失败。
- 分析器线索不会放宽报告准入。动态验证、独立机器复核执行、认证与签核 UI 仍是独立能力。
