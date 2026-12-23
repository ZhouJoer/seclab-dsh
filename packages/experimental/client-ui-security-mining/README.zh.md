---
description: "Mining v2 的创建、生命周期、复核、签核和报告界面。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-security-mining

[English](README.md) | 中文

## 概述

这个实验性 Client 插件为安全工作台提供 Mining v2 创建和项目贡献。它接受本地绝对目录，或 HTTPS Git URL 与修订，执行 Host 预检查，创建一个独立 Session，捕获不可变源码快照，并展示固定的分析、验证、机器复核、人工签核和报告阶段。

通用 security-analysis UI 只拥有类型化的创建与项目 slot。这个包或其生成的 Host Remote 命名空间缺失时，工作台会明确显示 Mining v2 不可用，不会进入旧 mining 流程。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用方式

通过 `dsh` profile 组合 `@deepseek-ai/dsh-experimental-security-profile`、`@deepseek-ai/dsh-experimental-security-web-profile` 和受支持的 Web 应用。安全 Web profile 在通用安全工作台贡献之后包含本包。应用仍必须通过 `dsh` 启动；本包没有受支持的独立入口。

从现有安全工作台入口选择**新建挖掘任务**。表单会显示继承的 Workspace 名称和完整目录，并允许操作者在创建前选择另一个已注册 Workspace。创建前必须通过源码预检查。首次创建尝试后，表单会锁定输入，重试复用相同的 Workspace、项目、Session 和快照操作标识。成功响应会保证独立 Session 已归入该 Workspace，之后界面才会打开它。

工作台任务列表会显示每个已绑定 Mining 任务所属的 Workspace 名称与完整路径、当前生命周期阶段、运行与发现项数量，以及进入独立对话和任务进度的链接。项目控制跟随持久化的 Mining v2 投影。读取失败时保留最后加载的项目并提供重新加载。变更失败时保留完全相同的请求用于重试。中断项目需要显式恢复；受阻扩展尝试继续显示已保存的原因。只有完成机器复核的发现才可进行最终人工签核。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

本包挂载生成的 `securityMining` Remote，注册 `security-mining-project` 和 `security-mining-list` 实时资源，并向 `security.workbench.mining.creation`、`security.workbench.mining.overview` 和 `security.workbench.mining.project` 提供稳定组件。产品状态保存在 `@deepseek-ai/dsh-security-mining` 和 `@deepseek-ai/dsh-security-mining-controller`；React 状态只包含草稿、保留的读取结果，以及当前浏览器流程使用的请求标识。

创建流程把目标、可选构建提示和可选范围说明格式化为带版本的 Session 目标，并把操作者明确选择的 Workspace 身份发送到 Host。因此所有模型可见目标都会保留在 Session 日志中，而 Workspace 归属仍属于可重试的 Host 创建操作。扩展执行只使用项目计划中已锁定的条目，并通过类型化控制器 action 发送 JSON 输入。

| 源码 | 职责 |
| --- | --- |
| [`src/client/MiningCreation.tsx`](src/client/MiningCreation.tsx) | 源码、Workspace 与目标入口。 |
| [`src/client/MiningOverview.tsx`](src/client/MiningOverview.tsx) | 实时任务列表与 Workspace 归属显示。 |
| [`src/client/MiningProject.tsx`](src/client/MiningProject.tsx) | 持久生命周期、复核、签核与报告控制。 |
| [`src/client/resource.ts`](src/client/resource.ts) | Remote 资源保留与请求状态。 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Mining Session controller](../security-mining-controller/README.zh.md) — 持久项目、Session 与 Workspace 绑定。
- [Mining 生命周期核心](../security-mining/README.zh.md) — 快照、证据、复核与报告状态。
- [Security workbench Client](../client-ui-security-analysis/README.zh.md) — 导航与类型化贡献 slot。

-----

<a id="model-experience"></a>
## 模型体验

### 独立挖掘 Session

#### 模型看到的内容

模型会收到创建独立 Session 时记录的版本化 `security-mining-objective` 消息、安全 profile 提供的 Mining v2 工具定义，以及 Session 保留的工具结果。仅存在于浏览器的标签、表单草稿和重新加载错误不会成为模型输入。

#### Token 影响

初始目标和后续 Mining v2 工具调用按照已记录文本与结果大小占用上下文。本 UI 包不会加入隐藏提示词。

#### KV Cache 影响

固定的 Mining v2 工具定义保持稳定。项目状态通过已记录工具结果进入上下文，不改变系统提示词。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 第一版 UI 接受本地绝对目录和 HTTPS Git 修订。创建时暂不开放扩展选择；配置的默认激活项仍由 Host 组合负责。
- 动态验证细节通过独立 Session 工具执行。项目页推进持久化验证阶段，不重复 provider 专用控制。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
