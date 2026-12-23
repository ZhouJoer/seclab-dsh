---
kind: upgrade-guide
description: "安全 profile 移除旧 Workbench 挖掘工具和 Docker 工具箱环境，改用 Mining v2。"
---

# Mining v2 替代旧 Workbench 挖掘工具

[English](guide.md) | 中文

## 变更

安全 profile 不再提供 `security_mining_process`、`security_plan_mining`，也不再提供由 `dsh-security-toolbox:latest` 支持的 `mining` 环境。已有的旧 Workbench 挖掘项目仍可只读查看，也可为新的 Mining v2 后继任务提供输入，但不能恢复已退役的执行流程。

新挖掘任务使用专用的 `security-mining` Agent preset、`security_mining_scope` 和 `security_mining_run`。源码检查使用 `security_mining_snapshot`、`security_mining_glob`、`security_mining_search` 与 `security_mining_read`；通用 Workspace 文件工具不可用，因此任务放置位置不能替代项目快照成为源码。只有部署配置为某个分析器或验证器指定 Docker 启动器时才需要 Docker；任务创建、源码捕获、静态证明、复核、签核和报告存储都不依赖旧工具箱镜像。

## 迁移

1. 从自定义提示词、skill、任务定义和工具允许列表中移除 `security_mining_process` 与 `security_plan_mining`。通过 `security_mining_scope` 和 `security_mining_run` 的类型化 action 推进项目；把通用 `read`、`glob` 或 `grep` 源码调用替换为四个 `security_mining_*` 快照工具。
2. 移除选择 `mining` 安全环境或构建 `dsh-security-toolbox:latest` 的 overlay。直接配置需要的 Mining v2 分析器或动态验证器 adapter；只有启动命令为 `docker` 的 adapter 才保留 Docker。
3. 如果旧项目的名称、目标和源码引用仍有用，请以只读方式打开该项目并选择“新建挖掘任务”来创建后继任务。后继任务会捕获新的不可变源码快照，不会复制旧证据或执行状态。
4. 创建一个新挖掘任务，确认专用 Session 提供六个 Mining 工具，但不提供通用 Workspace 文件或执行工具。确认安全工作台显示其 Workspace 和实时生命周期状态，然后获取源码并检查 `security_mining_snapshot` 报告的是所选项目源码。
