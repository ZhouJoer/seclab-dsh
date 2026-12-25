---
description: "安全工作台的可选组合。"
kind: "package-bundle"
---

# @deepseek-ai/dsh-experimental-security-profile

[English](README.md) | 中文

## 概述

在现有聊天界面中查看安全项目、检查、环境与证据，并审核验证计划。这个可选扩展保留原有聊天和工具卡片。所有操作经安全领域服务核对权限。外部工具需要单独配置。

## 目录

- [使用](#use-this-package)
- [实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用

安全 Web 配置默认关闭 [Advisor](../../subagent/helper/README.zh.md)。启用 `/advisor proactive` 后，探索阶段每条用户请求最多可向已配置的 API 服务商或 Codex 后端自动咨询一次。会话日志记录问题和结果。即使任务复核选择本地模式，也可能消耗服务商额度。自动和手动咨询共用准入检查、间隔、超时和预算。本次请求已有手动咨询，或自动尝试失败，均不再自动发起。使用 `/advisor normal` 只保留手动求助，使用 `/advisor off` 关闭 Advisor。这两个命令都不会改变任务复核方式。

当前请求中主模型累计输出达到 `advisorMinOutputTokens`（32,768）后，才会考虑自动求助。输入、缓存读取、摘要和复核均不计入。`security-review` 插件检查上次咨询后最近 `advisorWindowSteps`（8）个有观察结果的步骤。含最新一步在内，至少 `advisorStallSteps`（3）步只能包含已完成且结果可用的检查，其中至少两种检查要产生不同结果。计入的检查必须重复先前的输入和结果，除非已记录的未完成目标连续 `advisorStallReviews`（2）次[定期复查](../security-analysis/README.zh.md)都没有进展。命令失败、读文件或只重复同一项检查都不足以触发咨询。

顾问会收到已保存的目标、最近一次公开陈述（如有）和每种检查的一条结果摘录，每项限 `advisorExcerptChars`（512）个字符。目标缺失或请求超过 `maxRequestBytes` 时跳过咨询。建议仍需核实。退出积极模式或发送新请求会取消正在进行的咨询。一次咨询可能包含多步只读模型调用。

Bundle 在 profile、home 和显式 CLI 补丁之前提供工作台默认值。源码启动器初始化 profile 后启动标准 `dsh`，不会替换已保存的工作台配置。`environmentConfigurationPath` 选择启动目录下的 `.dsh/security-environments.json`。工具箱选择使用 `.dsh/security-tools.json`；该文件不存在而 Harness home 已有 `security/tools.json` 时，默认继续使用旧文件。显式 `toolConfiguration.path` 始终选择指定文件。当前客户端接入操作者已安装的工具和已配置 Docker 镜像，不下载或安装它们。预设设置 `tool-jobs.waitMode: activity` 和 `maxWaitTimeoutMs: 60000`；普通 profile 保持等待任务完成。合入上游后查看[分叉兼容清单](../../../scripts/security-compatibility.json)并运行 `pnpm run check:security-compatibility`，它报告两个提交标识并检查构建产物导入、Loader 行为和 Session 记录回放。分析测试要求 PATH 中存在 Python。

该 profile 会挂载 [security-mining](../security-mining/README.zh.md)，把源码快照放在启动目录的 `.dsh/security-mining-v2/snapshots`，并允许从 `github.com` 进行 HTTPS Git 捕获。GCC 适配器使用 OCI index digest 固定为 `sha256:5c2f83335c97e233c80d2bc754bd5c46b2d9c32f236a765a4ac40a59f216c064` 的 Docker Official Image `docker.io/library/gcc`；选择它是因为该固定镜像提供 GCC 16.2.0 和 GCC SARIF 诊断能力，不表示认证或背书。profile 不会拉取镜像；请先为 `linux/amd64` 预载这个精确 digest，再启动 profile。每个 GCC 分析器容器都关闭网络，采用只读根文件系统、非 root 用户、移除 capabilities，并限制 CPU、内存、PID 与运行时间。经校验的一次性源码副本是其唯一的可写 Host 挂载，容器还会得到容量受限的 `/tmp` 临时文件系统。镜像层位置由 Docker 管理；系统盘不得写入时，应在拉取前配置 Docker 数据目录。

专用 `security-mining` preset 使用当前 Mining Session 的 provider，并且只把所选 Workspace 用作 Session 放置位置。项目源码身份来自获取阶段捕获的不可变快照。模型调用快照读取或搜索工具后，返回的 manifest 路径与源码摘录会进入 Session 日志，并在下一次请求中发送给该 provider。这些工具默认启用且没有单任务关闭开关；当 provider 未获准接收所选源码时，请不要启动或继续模型驱动的 Mining Session。

Mining 复核默认使用 `local` 方法，不会发起模型复核请求。操作者选择 `model` 或 `combined` 并运行独立 Mining 复核后，配置的复核服务商会收到项目与发现项记录、快照清单与覆盖信息，以及发现项引用的有界源码摘录。若 profile 同时配置了复核 provider 与 model，worker 使用该配置；否则使用当前 Mining Session 的 provider 与 model。复核问题和结果会保留在 Session 日志中。使用 `/review-method local` 可停止这些模型复核请求。本地模式不影响项目创建、快照捕获、静态分析器或本地项目浏览，但在选择 `model` 或 `combined`，或安装其他合格 worker 之前，这个 worker 无法推进机器复核阶段。

此 profile 将 `llm-deepseek` 的默认请求输出上限设为 65,536 个 token。如果本地补丁为设置 `models` 替换了适配器的 `config`，请在 `models` 同级保留 `maxTokens: 65536` 以沿用此默认值。可在本机运行 `dsh --profile security --dump-config` 检查合并结果。显式设置的模型和单次请求上限优先。自动压缩会预留实际生效的输出上限。安全预设将 `cachedHeadroomTokens` 设为 16,384，推迟对缓存命中占比较高的输入进行改写。改写前缀后，下次请求仍可能需要重建缓存。摘要有独立的输出上限，默认沿用最近一次回复所用的模型，也可在 [compaction-basic](../../compaction/compaction-basic/README.zh.md) 单独配置。手动咨询超时后，可在子会话历史中复核中间观察。

此 bundle 随安装提供，默认关闭，需要显式选择。在专用 profile 中按顺序组合 `@deepseek-ai/dsh-base`、应用 bundle、`@deepseek-ai/dsh-experimental-security-profile`。Web 还需在最后加入 `@deepseek-ai/dsh-experimental-security-web-profile`。使用 `dsh --profile <name>` 启动。Web 对话会使用已配置的 `local` 环境自动初始化任务，包括启动目录以外的工作区。精确的 `taskIntake.workspaces` 映射和已保存的工作区选择优先于此默认值。详见[安全分析](../security-analysis/README.zh.md)。

-----

此组合包含固定离线 `packet-capture` provider 和 Windows 设备诊断。通过 [`pnpm security:python`](../../../docs/user/guide/security-analysis.zh.md) 初始化 Python 依赖；TShark 需单独安装，浏览页面不会触发探测。导入及分析抓包的步骤见 [Windows 无线流程](../../../docs/user/guide/security-analysis.zh.md#windows-wireless)。

现有 Playwright MCP provider 通过默认关闭的 `security-browser-use` 和 `security-browser-playwright` 条目提供。在创建或恢复 Session 前启用两者；[网页登录指南](../../../docs/user/guide/security-analysis.zh.md#browser-login)提供覆盖配置。安全 preset 不另行实现浏览器驱动。

<a id="understand-the-implementation"></a>
## 实现

<details>
<summary>实现细节</summary>

[安全 Web profile](../security-web-profile/README.zh.md) 以 `security-review` 为 ID 加载 `./review` 插件。它为任意工作区使用安全预设的顶层会话注册 `premise_check` 和任务复核。模型复核使用当前任务的服务商和模型，在独立的无工具会话中运行。如需指定其他路由，在 profile 补丁中同时设置 `security-review.config.provider` 和 `security-review.config.model`。自动实验复核的 `automaticExperimentMaxTokens` 默认允许输出 32,768 个 token，包含推理。未指定 `automaticExperimentReasoningEffort` 时，优先使用模型支持的交付档位（`recoveryReasoningEffort`，默认 `high`）。不支持时回退到模型声明的默认档位或唯一支持的档位。两者都没有时沿用服务商默认设置，跳过隐式补交。显式空字符串也选择服务商默认档位。模型支持交付档位时，输出触顶或正文为空的实验复核可按原格式补交一次，禁用工具，`recoveryMaxTokens` 默认允许输出 16,384 个 token。准入时为两次请求预留预算。其他复核未指定推理档位时使用服务商默认值，补交须显式开启。`recoveryEnabled` 设为 false 可关闭所有复核补交，设为 true 则要求模型支持交付档位。

顾问与复核共用 `maxTokensPerTurn`，默认每轮 400,000 个 token。正常完成的请求计入未缓存输入、缓存写入和输出。设置 `reviewCountCacheReads` 为 true 可计入缓存读取。用量记录保留完整总数。请求失败或缺少用量时至少扣除预留额度。预算不足时会列出已计用量、缓存读取、待结算额度、交接预留和剩余可用量。未绑定来源的检查点仍待验证，保存回执会提示如何引用原始调用或结果。

模型复核模式下，公开答复中出现排除性判断时，可在下一次模型请求前独立复核其适用范围。每次用户请求最多一次，比较先前的公开陈述和最多八条更早的结果摘录，共用复核预算并保留交接额度。如果判断前最近一条可用回执标明覆盖不完整，或只返回部分页面，单条结果即可触发检查，`exclusionCoverageSignals` 还会匹配全称判断。仅为复核而缩短摘录不会触发这条规则。若没有获得有据可查的质疑，主模型仍会收到这条结果的覆盖范围提醒。单个 JSON 对象可放在 Markdown 代码围栏中，围栏后不能附加说明。只有能核对结果引用和原文、提出其他解释并给出区分方法的质疑才会传给主模型。若仅行首标签冒号后的空格数不同，整行能唯一匹配时会恢复原文。主模型仍须核验解释。可按工作语言配置 `exclusionReviewSignals`，设为空数组可关闭此项检查。`exclusionReviewPairs` 和 `exclusionReviewChars` 分别限制结果数量和每条摘录的字符数。

Host patch 挂载领域服务和专用 provider。bundle 向 `agent-preset-registry` 注册声明式安全 preset，Web patch 将其设为默认值。安全 preset 包含原生文件读取、写入、编辑和搜索，Windows 上的 PowerShell 或 POSIX 上的 Bash，以及 jobs、goal、todo、安全方法、网页检索和 compaction。协调者与采集角色可在继承的 DSH 权限下运行工作区脚本；研究和复核角色保持仅访问证据的权限。委派先组合父级 preset，再应用子角色过滤。默认 profile 和 agent-loop 保持不变。不发布 invariant companion，因为此包拥有可撤销的组合注册，业务状态由领域服务持有。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [实验性插件](../README.zh.md)
- [架构](../../../docs/architecture.zh.md)

-----


此 profile 默认在任务静默五分钟后自动[分析改进点](../security-analysis/README.zh.md#continuous-improvement)。分析使用独立模型 Session，产生额外模型用量；可在 overlay 中将 `security-workbench.config.evolution.auto` 设为 false，仅保留手动分析。

<a id="model-experience"></a>

## 模型体验

### 安全上下文

#### 模型看到的内容

preset 提供通用 `skill` 加载工具。安全方法摘要进入已记录的技能目录，选中的方法正文通过工具结果加载。`security_scope` 由领域服务提供，将项目状态记录在 Session 中。检查完成后，会话记录会绑定调用和结果摘要值，模型不会再收到单独的成功通知。缺少引用时可以用 `premise_check inspect` 查询。执行不完整且工具尚未报错时，会额外提示原因。检查点区分分析内容、验证状态和下一步。展示时省略的文字可在原始工具调用中查看。后续提交的 `contradicted` 结果会阻止依赖同一主张和范围的已登记操作，即使此次没有指定操作。复核证据后需重新登记受影响的操作。复核通过 `security_command` 提交的检查点时，保留调用方提供的操作 ID 和修订号。

#### Token 影响

安全分析预设把 `readDefaultLimit` 设为 256 行。模型可指定更大的读取范围，最多读到 `readLimit`（默认 2,000 行），也可用 `offset` 续读。此 profile 将 `analysisTurnTokens` 设置为每次用户请求的分析 360,000 个探索 token，包含内部续行；服务默认值为 120,000。默认计入未缓存输入、缓存写入和输出。设置 `analysisCountCacheReads: true` 可同时计入重复的缓存读取。完整模型用量仍会记录，因此这一限额不等于计费用量或上下文窗口上限。此 profile 允许五个有界收尾工具步骤，用于查看已有证据、准备和保存检查点；这些步骤不允许新探索。[分析服务](../security-analysis/README.zh.md#model-experience) 会在探索达到预算时提供阶段总结。

#### KV Cache effect

工具定义和工作流指引保持稳定。裁剪早期结果会改变请求前缀。若提供方报告的缓存读取减少，下一次请求的输入总量即使降低，计入探索额度的用量仍可能增加。安全分析配置将 `spill-policy.maxInlineTokens` 设为 6144。大结果写入磁盘后，按预览中的路径读取相关原文，再据此作出判断。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 界面在打开、连接重置、刷新及操作后重新读取状态；provider 进度仍需刷新。子 Session 的详细过程通过原有 jobs 和会话导航查看。实际工具可用性及尚未完成的环境验收以[安全分析说明](../security-analysis/README.zh.md)为准。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作记录（非规范）</summary>

无。

</details>
