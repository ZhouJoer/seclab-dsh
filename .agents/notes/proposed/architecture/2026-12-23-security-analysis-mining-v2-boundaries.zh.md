# Agent Note: Security analysis 与 mining v2 保持独立所有权和扩展约束

Status: proposed

[English](2026-12-23-security-analysis-mining-v2-boundaries.md) | 中文

## 问题

安全 profile 当前暴露两套持久化和生命周期规则不同的 mining 实现。security-analysis Workbench 负责原地分析的 mining module，`@deepseek-ai/dsh-security-mining` 则负责不可变源码快照和独立项目 journal。产品入口仍选择 Workbench 实现，因此即使 v2 domain 已经拥有等价能力，新增 mining 行为仍需要同时修改 Workbench controller、模型工具、provider、Session 集成和客户端 UI。

普通安全分析也存在相近的扩展问题。module 元数据、工具可见性、provider 授权、任务初始化和客户端选项分别编码在不同清单与分支中。插件可以增加工具，却不能连同自己的有序步骤注册一个完整分析 module，同时继续遵守 Workbench 的证据、复核和报告规则。

两个产品拥有不同状态。共享 journal、项目聚合或 Session 会耦合其迁移与失败恢复；完全不共享设计规则，又会重复注册、生命周期、错误和呈现方面的缺陷。

## 提案

`security-analysis` 继续作为普通逆向工程、Web、IoT 和授权渗透测试任务的产品。其 active module 和任务定义来自可逆注册表。贡献项声明稳定身份、模型发现信息、既有角色、工具、provider operation、有序分析步骤，以及把已接纳步骤输出转成 Workbench evidence 的适配器。Workbench 继续负责 authority、证据准入、复核与报告生成。

`security-mining` v2 成为创建新 mining 项目的唯一实现。它保留从 intake 与不可变 snapshot，经 analysis、validation、独立机器复核和已认证人工签核，直到 report 的固定生命周期。插件只能在具名类型化槽位注册带版本的阶段。阶段不能新增生命周期状态、推进项目、签署 finding 或替换报告准入。

专用 controller 负责每个 v2 project 与 Session 的一一绑定。controller 创建并协调这对资源，提供 Remote API 和 Session 范围内的模型工具；Session binding 已经确定归属时，它拒绝调用方自报 project identity。模型可见的 objective、项目设置、扩展计划、阶段输入、阶段结果和报告引用都可以从 Session log 重建。

现有安全工作台通过类型化客户端贡献保留 Mining 导航位置。v2 客户端包负责 mining Remote 调用和状态；普通分析客户端包不导入该实现。旧 Workbench mining 记录和 Session 内容保持可读，但所有 mutation、execution、recovery 和 prompt continuation 都被拒绝。用户可以根据保留的目标与源码引用显式创建 v2 successor；successor 重新捕获不可变 snapshot，不复制中间状态。

### 范围边界

两个产品共享注册释放、结构化错误、持久化兼容、Session 重建和客户端呈现的设计要求。它们不共享 journal、项目类型、生命周期状态、Remote 状态，也不共享可能独立演进的实现 helper。

已提交的 `security_workbench` 和 `security_mining_v2` version-one 数据保持原位。兼容 reader 可以按照各自存储规则增加 successor 与可选记录，但任何迁移都不得改写、删除、双写或静默重新解释已提交的 predecessor。

## 考虑过的替代方案

**把 mining v2 移入 Workbench controller。** 不采用，因为一个聚合会同时负责两套生命周期与持久化模型，DSH 或 Workbench 的变化又会扩散到 mining 执行和恢复。

**保留两套可写 mining 实现。** 不采用，因为用户可以从同一产品入口创建具有不同证据与恢复保证的项目。双写或回退会让部分失败后的 authoritative journal 无法确定。

**让普通分析与 mining 共享通用工作流引擎。** 不采用，因为两者的固定 authority 和完成规则不同。两个产品共享注册与生命周期设计规则，但各自保留目的特定的类型与状态。

**允许 mining 插件提供任意生命周期图。** 不采用，因为插件自定义的完成、复核或报告 transition 可以绕过不可变 snapshot 与独立签核。具名槽位在不转移核心 authority 的前提下提供扩展能力。

## 验收标准

- 迁移期间，聚焦测试始终能够区分现有普通分析、旧 Workbench mining 历史和 security-mining v2 行为。
- 五个内建普通 module 和一个 fixture module 从 active registry 派生 discovery、authorization、tools 与 ordered steps；卸载 fixture 会移除全部贡献。
- v2 project 冻结 extension plan、持久化每次 attempt，并且只按显式 recovery 规则恢复；缺少 durable snapshot、review、signoff 或 report record 时不能进入 completed 状态。
- 每个新 v2 project 恰好拥有一个专用 Session；在创建流程的每个失败点重试，都会收敛到同一 project 与 Session。
- 已发布 Mining 入口只创建 v2 project。旧 Workbench mining 保持可读，并拒绝 UI、Remote、模型工具、provider、recovery 和 prompt 写路径。
- cutover 完成前，普通分析、v2 mining 和旧流程只读 replay 都拥有产品级 recorded-session 证据。

## 风险

**不完整切换遗留隐藏 writer。** 产品切换与集中式旧流程写 guard 同时落地。测试直接调用每条 Host 路径，不依赖 UI 隐藏控件。

**扩展元数据与执行漂移。** registry 把完整 descriptor 冻结到 durable project state，在工作开始前校验依赖，并在所需实现或版本不可用时失败。

**Session context 遗漏 domain 输入。** 模型适配器在调用 domain 工作前追加已接纳输入；snapshot 测试只从日志重建请求，不读取 live domain service。

**大范围重构掩盖兼容缺陷。** 每个实施阶段保留聚焦 commit，运行对应持久化与生命周期测试，并保留已提交 predecessor fixture。
