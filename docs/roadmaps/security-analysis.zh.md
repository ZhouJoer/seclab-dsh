---
description: "安全 Harness 的交付优先级、依赖和验收条件。"
---

# 安全 Harness 路线图

[English](security-analysis.md) | 中文

## 摘要

[环境管理方案](environment-management.zh.md)覆盖运行时选择、工具链、依赖初始化与分阶段验证。

专项评估见 [Advisor 功能实验评估报告](advisor-evaluation-2026-10-15.zh.md)，涵盖高级模型求助的触发、诊断价值、等待成本和验收标准。

[安全增强与交互精简计划](security-harness-simplification.zh.md) 维护当前重构顺序和实施清单。本路线图保留专项能力待办和已记录的交付范围；其中的优先级标签不覆盖该计划。[包参考](../../packages/experimental/security-analysis/README.zh.md) 维护当前运行行为和工具兼容矩阵，[用户指南](../user/guide/security-analysis.zh.md) 维护启动方式。

## 目录

- [Provider 适配](#provider-adaptation)
- [功能 TODO](#feature-todo)
- [当前基础](#baseline)
- [交付里程碑](#delivery-milestones)
- [工具与环境扩展](#tool-and-environment-expansion)
- [发布验收](#release-acceptance)

<a id="provider-adaptation"></a>
## Provider 适配

[Provider 设计](../../packages/experimental/security-analysis/README.zh.md#provider-design)维护当前行为。以下交付顺序始终保留 Shell 和自定义脚本；外部 Kali 继续由操作员管理。配置与资产准备不应消耗反复的分析轮次。

Kali 技能层已交付：`pentest` 模块启用 `security-kali` 方法，含改写的场景 playbook、工具选型指南（上游 kali-pentest，见包内[适配审查](../../packages/experimental/security-analysis/resources/skills/sources.md)）与 pentest 工具目录条目。下方适配器批次仍待完成且范围不变。

| 批次 | 范围 | 验收 |
|---|---|---|
| 0 | 保留不支持环境及操作的原生发现 | 外部容器与发现回归测试已覆盖。 |
| 1 | Ghidra 只读查询、ADB 查询、Wi-Fi/BLE 离线分析；自动二进制资产与任务环境继承 | 已实现；Loader 和 UI 夹具覆盖路由与证据。Windows 本机 radare2、r2ghidra、JADX 和 TShark 通过已安装工具测试。3081 上的真实模型 Web 流程通过自动文件资产及 radare2/Wi-Fi 观察验收，并保存了证据。Ghidra headless 已通过 Windows 和 Linux amd64 Docker 验证。Android 与外部 Kali 组合仍待验证。详见[验收矩阵](../../packages/experimental/security-analysis/README.zh.md#tool-inventory-and-acceptance)。 |
| 2 | Ghidra 写操作/Frida、Web/external-web、native/offline 分单元交付 | 待实现；复用已批准计划与 security_execute。 |
| 3 | Nmap、Nuclei 分别交付 | 待实现；部署限额、目标和模板绑定项目范围及已批准计划。 |
| 4 | Metasploit 查询、选项、recipe 与明确选择的验证 | 待实现；保留高级流程。 |
| 5 | 外部 Kali 传输、结果回收、执行身份和取消 | 待实现；不转移容器所有权。 |

r2pipe、Capstone、pefile 和 Unicorn 保留 Python/脚本能力。Fastboot 和 John 执行接口继续暂缓。各批验收包括受影响测试、模型日志快照、文档及可获得的真实环境证据。模拟子进程响应不能证明真实工具兼容性。

<a id="feature-todo"></a>
## 功能 TODO

以下条目描述产品能力，不是测试清单。已有实现见“当前基础”；即使存在适配器或界面骨架，未勾选项仍表示功能尚未完整交付。

### P0：可用的逆向分析 Agent

- [ ] **项目首页与复盘**：在聊天输入框之外提供持久项目入口，展示资产、覆盖情况、阻塞及最新复盘；直接打开可读报告，关联证据和子 agent 摘要，不必手动搜索知识库。
- [ ] **ELF/PE 结构化分析**：用维护中的解析库提取头、节、段、符号、导入和相对地址，让模型依据解析字段推理，减少从十六进制文本计算偏移。
- [ ] **受管理的 Ghidra 工作流**：启动已配置 GUI、导入并绑定样本、显示分析进度，在项目内浏览反编译、汇编、交叉引用和允许的分析数据库修改。
- [ ] **有证据关联的独立复核**：持久化复核结论、支持/反对证据与未决判断，将纠正记录关联到原发现并呈现在复盘中。
- [ ] **长链路检查编排**：把依赖计划转为可执行任务，分配有边界的子任务，遇阻时继续独立检查，在明确核对状态后恢复工作。
- [ ] **项目预算**：强制限制累计委派次数、token/费用及重复失败次数，展示消耗，允许操作者暂停或调整限额。
- [ ] **可用的受控动态分析**：预览版本化观察/验证脚本，说明精确目标与影响，持续显示有界事件摘要，展示清理结果及静动态位置关联。

### P1：工具、知识与 Android 工作流

- [ ] **工具与环境管理页**：配置工具路径和版本，展示角色权限与就绪状态，管理本地 Docker/Kali 环境和资源占用，区分安装情况与可执行能力。
- [ ] **Android 分析工作流**：连接已授权设备或模拟器，导入 APK/DEX/SO，关联 Manifest 组件、Java/Kotlin 方法及 JNI 入口，并引导准备 Frida 前置条件。
- [ ] **知识工作流**：把项目发现和复盘整理为可审核的复用方法，增加结构化关系过滤、适用条件/版本，以及知识、发现和原始证据间的导航。
- [ ] **操作者交互**：提供清晰的计划批准/撤销、项目停止/恢复、实时任务进度与断线恢复；保留聊天，同时让领域操作容易找到。
- [ ] **可扩展角色与任务模板**：可注册角色工具策略、任务提示词、完成条件和环境要求，不必修改固定的内置角色表。

### P1.5：CVE 挖掘（N-day 盲测复现）

- [x] **挖掘 provider**：受管 Docker 环境中经审批的 `mining` build/run 操作，构建根按标签隔离，选择容器内已注册工具，支持 `{sourceDir}`/`{buildRoot}` 占位符，sanitizer 崩溃按观察记录（`packages/experimental/security-analysis/src/mining-provider.ts`）。
- [x] **挖掘方法与任务**：`security-cve-mining` 技能、`mining` 委派任务类型、工具箱 `mining` 集合（git/cmake/make/gcc/clang/pkg-config 定义）与构建工具链镜像配方。
- [x] **盲测基准 harness**：`pnpm security:cve-bench` 准备固定漏洞/修复检出与补丁线索，生成盲测任务与 overlay，无头启动案例，机械重执行运行对并对 journal 或导出报告评分；四个种子案例位于 `resources/cve-cases/`。案例 `webAccess` 从机制上禁用 web 搜索/抓取以保证盲测；toolbox 镜像经 `pnpm security:toolbox` 构建，内置差分运行器 `diffcheck.py`。
- [x] **真实模型盲测验收**：libtiff col-offset 案例经无头启动端到端跑了两轮。第一轮重建了根因但差分无法执行（mining 容器缺少无头启动路径）；补上"计划执行触发容器启动"后，第二轮记录了 finding，其 PoC 对通过机械差分重执行，判分 4/4。选靶核查结论：libssh 2026 年的修复逐项检查后搁置（CVE-2025-4877 需 >256MB 输入且仅在 32 位溢出；SFTP long-name 溢出在 Linux NAME_MAX 下填不满 350 字节缓冲；kbdint、closed-channel 与 SFTP 队列修复需要完整会话驱动或缺崩溃 oracle）；libtiff `tif_getimage` col-offset 子字节越界读（2026-11-06 合入，公告待分配）成为截止日期后的展示案例。
- [ ] **Phase 2 模糊测试**：AFL++ campaign 与 campaign 级审批、崩溃收集、去重与最小化；无补丁线索的全盲档位。
- [ ] **Phase 3 公告数据**：经 web 服务获取 NVD/OSV、受影响版本范围分析与披露就绪的报告段落。

### P2：扩展安全子项目

- [ ] **Web 安全项目**：授权目标清点、暴露入口整理、会话/浏览器环境与受控验证模板，复用同一套证据和授权服务。
- [ ] **IoT 与固件项目**：固件组成和文件系统清点、架构识别、服务/配置分析，以及具备明确恢复方案的设备专项环境。
- [ ] **更多工具 provider**：只读 fastboot 清点及带资源限制的授权离线 john 审计；设备写入保持为独立授权能力。
- [ ] **远程实验室与语义检索**：增加远程环境所有权/清理和知识语义检索，同时保留项目隔离与精确证据检索。

<a id="baseline"></a>
## 当前基础

工作区已包含可选 Host/Web profile、证据日志与 FTS 索引、不可变制品、四阶段检查、验证计划授权、中断核对，以及 Ghidra/Frida/Android 专用适配器。内置二进制检查、角色工具权限和任务提示词支持协调者、侦察者、逆向分析员、研究员和复核者 Session。安全 Web 默认端口与通用 Web 分离。操作者可控的解除封印模式以直接执行契约顶替各绑定会话的角色提示词，并锚定任务登记范围。这些基础能力仍处于实验阶段。

借鉴 PentAGI 的专职委派、资料检索和精简结果报告，同时保留明确的项目/Session 角色、证据引用、用户授权及独立复核。提示词不将所有未来操作视为预先授权；子 agent 报告不能扩大范围或冒充用户。实现细节由[角色及提示词定义](../../packages/experimental/security-analysis/src/workbench/roles.ts) 维护。

已执行真实 Windows Frida 正常结束/取消，以及本机 Docker 生命周期验证。教程 hello_world AArch64 样本的真实 DeepSeek 调用已跑通导入、静态证据、检索和 fresh 子 agent 报告，但暴露了模型对 ELF 偏移和符号的错误解读。Ghidra GUI 集成、Android 设备分析、完整四阶段验收及真实模型 GIF 仍未完成。目前没有可用 Android 设备；模拟与无密钥回放不能替代这些检查。

<a id="delivery-milestones"></a>
## 交付里程碑

| 优先级 | 交付项 | 依赖 | 完成条件 |
|---|---|---|---|
| P0 | 受管理的 Ghidra GUI 启动、导入与程序绑定 | 兼容 Ghidra/JDK 和已编译管理扩展 | 导入授权 PE/ELF/SO，核对实测哈希，拒绝程序切换错误归属，验证并发读写租约、超时及 GUI 关闭 |
| P0 | Android 静动态闭环 | 已授权设备/模拟器、adb、JADX 和 Frida 前置条件 | 关联 Manifest 组件、Java/Kotlin 方法和 JNI 模块；覆盖设备断连、模块不符及不完整反编译；授权 APK 完成四阶段 |
| P0 | 持久化独立复核与委派验收 | 现有角色绑定和证据记录 | 持久化关联证据/版本的复核结论；通过真实 preset 执行 fresh 子 Session；拒绝外项目证据、角色越权及不兼容任务；保留复核 Session 链接 |
| P0 | 完整证据与恢复生命周期 | provider 生命周期钩子和制品存储 | helper 失败/输出洪泛时保存原始观察；核对持久化进程/容器所有权；重启不重放 spawn/注入；证明取消保留外部进程 |
| P1 | 工作台完整工具管理 | 实时环境清单、手动安装链接和遵循 DSH 权限的原生脚本工具 | 增加兼容检查及环境租约展示 |
| P1 | 工作台操作完善 | 权威领域状态和生成的 Remote | 展示委派摘要、证据偏移、资料链接、复核状态与实时进度；测试停止/重连/核对；录制真实服务与模型 GIF |
| P1 | 知识质量与检索 | 项目证据和已审核共享经验 | 增加结构化关系过滤、多语言标识符/地址案例、隔离重建测试及来源版本复核；共享经验不能隐式成为项目证据 |
| P2 | Web 安全子项目扩展 | 可复用 provider/角色/任务注册及隔离环境 | 在授权测试应用交付允许范围内的目标导入、入口整理和经批准的有界验证，复用证据及授权生命周期 |
| P2 | IoT 子项目扩展 | 设备租约、镜像身份及复位/清理计划 | 先交付固件清点和只读镜像分析；环境与清理可复现后再加入设备专项验证 |

P0 完成首个逆向分析版本；P1 在闭环之后改善操作与维护；P2 引入新项目类型，不扩大首版授权范围。排期由依赖决定，所需环境落实前不承诺日期。

<a id="tool-and-environment-expansion"></a>
## 工具与环境扩展

| 领域 | 首版处理 | 下一步准入要求 |
|---|---|---|
| 二进制初筛 | 内置身份/十六进制/字符串观察 | 需要节区/导入元数据时优先采用维护中的解析库，保留不完整结果语义 |
| Ghidra、JADX、Frida、adb | 专用适配器与固定操作集 | 完成 P0 真实环境矩阵后再声明支持组合 |
| Kali/Docker | 用户选择本地镜像，管理任务自有生命周期并限制资源 | 固定已测试镜像摘要与工具版本，持久化所有权和诊断，不静默更换镜像 |
| fastboot | 仅安装/版本登记 | 将只读清点与设备写入 provider 分开；写入前具备设备身份、明确计划和恢复验收 |
| john | 仅安装/版本登记 | 增加已授权离线审计 provider，落实不可变输入、CPU/时限、输出处理和清理后再启用执行 |
| Web/IoT 专项工具 | 首版没有执行 provider | 同时注册资产类型、工具能力、角色策略、提示词、环境需求和证据适配器 |
| 远程实验室与虚拟机编排 | 延后 | 创建环境前明确凭据、传输信任、所有权核对、取消和清理 |
| 语义检索 | 延后 | 评估检索质量和项目隔离，同时保留可重建的精确全文检索 |

新增工具必须同时提供调用入口、有界执行、环境检查、证据采集、角色拒绝测试与清理。注册 provider 不代表工具已安装或就绪。安装、系统提权和设备修改保留为明确的操作者行为。公开资料研究提示词排除私有样本数据；可强制执行的网络出口/数据防泄漏控制仍属后续工作。

<a id="release-acceptance"></a>
## 发布验收

1. 授权 Android APK/DEX/JNI、Windows PE、Linux ELF 样本完成四阶段，包含已验证、已反驳和证据不足的发现，并记录精确工具/运行时版本及原始证据。
2. 通过真实执行入口拒绝程序切换、PID 复用、过期批准、验证脚本变更、越权证据和子 agent 提权；验证原生脚本遵循继承的 DSH 权限。
3. 覆盖断连、目标退出、脚本异常、取消、输出洪泛、清理失败和 Host 重启，验证无副作用重放，清理失败后的不确定性明确可见。
4. 运行真实 Loader/profile 测试、无密钥 Session 快照、持久化类型检查、构建/类型/文档检查和浏览器流程，分别报告外部工具模拟与真实环境结果。
5. 只发布实际验证过的环境组合，列明剩余限制；GUI PR 附带真实服务、真实模型流程录制的 Web GIF。

<a id="web-delivery-scope-2026-09-22"></a>
## Web 交付范围（2026-09-22）

本地 Web 证据与复核优先交付，其余逆向 P0 保留在路线图中。已实现源码包括靶场目标记录、批准后的 HTTP GET/HEAD 采集、绑定发现版本的独立复核、项目修订报告和持久项目侧栏。旧文件记录保留原解析方式，安全日志仍为 version 1。

- 可用功能：操作者专属目标登记、不可变请求计划、原始 HTTP 证据、已确认/已反驳/证据不足复核、过期复核拒绝、项目 Markdown/JSON 报告及证据索引。
- 已实现本地镜像复用：操作者可登记已安装的 PentAGI Kali 镜像，无需重新构建。登记实测工具并固定不可变镜像 ID，可选能力失败仍可见。新登记或构建保留已有靶场使用的原镜像。真实复用入口已通过 HTTP、范围外连接拒绝、重置/恢复和缺失升级镜像核对；John 通过 `--format=crypt` 破解了固定 yescrypt 测试向量。
- 已实现但环境验收单独记录：官方 Kali 构建配方、固定 John yescrypt 向量、固定 Juice Shop 配方、显式生命周期操作和持久资源所有权。新构建产生独立镜像，已有计划保留实测镜像标识。
- 延后实现：Nuclei 执行与模板固定；Metasploit 结构化 RPC、模块目录和审核 check 白名单；Vulhub 精选配方部署；John 离线审计 provider；完整的逐工具任务占用展示与构建进度流；更完整的目标和入口分析界面；严格隔离网络的浏览器回环代理。
- 验证限制：Kali 软件包下载连续两次返回 HTTP 500/EOF，新工具箱镜像及其 John 检测尚未通过真实验收。全仓 Host 打包触及 Node 默认 4 GiB 堆上限，本次变更插件使用定向生成和构建。真实容器测试使用已有 Kali 镜像通过 HTTP 采集、范围外连接拒绝、恢复与重置身份核对，不能替代新版镜像验收。真实模型 Web 端到端验收及其 GIF 尚未完成。

Metasploit check 并不天然只读，部分上游检查会执行命令。模块的具体选项和副作用经审核并由 Host 适配器限制前，不开放执行。安装成功或版本匹配不能确认漏洞。

验证记录：52 项定向行为测试、19 项 Web/provider/Loader/组件测试、keyless security-workbench 会话回放及 3 项真实 Host/浏览器测试通过。已有镜像的 Docker 测试通过采集与重置/恢复核对，新工具箱构建仍未验收。完整 doc-sync 在文档网站测试创建符号链接时遇到 Windows EPERM，未关闭平台检查。 HTTP helper 被取消时可能只保留不完整进程输出，逐段持久化全部响应观察后续实现。

## 源码试点范围（2026-09-22）

已实现：不可变目录资产、有界源码工具、计划约束的 Python 与浏览器容器、返回已提交身份的观察重试、实例租约、模型结果分页、源码位置操作及观察类型标识。旧文件记录仍可读取。Python 和 Chromium 容器夹具已在无外部网络条件下通过。

Tufty 已通过配置好的 security profile 产出源码证据、离线执行、独立复核与报告。两个试点的 Session 调用、原始结果与证据哈希均已对应。66 项定向测试、7 项 UI 测试、2 项真实容器夹具、无密钥 Session 回放、构建和包发布检查通过。脚本失败与被推翻假设保留。浏览器连接及后续场景、真实硬件、修订后 finding hash 的复核和 Computer Use 尚未验证。Windows 符号链接限制阻塞 NodeNext 消费检查、ACP profile 检出及一项文档站测试。

webui_httpd 试点仅检查能力。DSH 已测量其 ARM32 小端 ELF 身份；受管理的 Ghidra 11.3.2 扩展与独立导入已准备，但 GUI 在 DSH 查询成功前关闭。操作者明确延期进一步 Ghidra 验收；不包含该二进制漏洞发现或执行。
