---
description: "受约束的安全分析、计划批准和项目证据。"
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-security-analysis

[English](README.md) | 中文

## 概述

使用独立 provider 和复核结论研究自有源码、二进制与 Web 目标。根据安全问题选择检查方法和验证深度，不要求固定顺序。操作计划需要用户批准，工具能力在执行时再次检查。人读报告是简短安全简报，原始证据仍可供深入分析。

## 目录

- [使用](#use-this-package)
- [实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)

经认证的操作者可导入粘贴的 UTF-8 文字、上传的文件或文件夹，以及明确选择的主机文件或目录。主机路径选择仅授权本次导入，模型导入仅允许已配置的导入根目录及当前任务的工作区。协调者可用 `import` 操作导入工作区中的确切二进制文件，交由专用适配器分析；其他任务的工作区及解析后超出这些目录的路径仍不允许导入。所有材料保存为不可变工件，并遵守配置的字节数和条目数上限。操作者导入 Remote 也接受不含材料的初始任务和明确选择的已配置环境 ID；创建任务不会保存工作区默认配置。操作者二次确认永久删除后，提交已删除任务的 ID 和所显示的修订号。它从历史提交中清除任务记录，并删除调用记录和非共享的存储工件。中断的清理会在重新打开时继续。共享工件引用、原始素材、工作区文件和独立聊天保留。所属靶场必须先停止或重置，再永久删除。摘要和报告使用简体中文，标识和路径保持原样。项目移除可恢复：移除会停止执行、停用项目关联并从活动列表隐藏；恢复后仍保持停止状态，且不会自动重新关联会话。 仅供操作员使用的 projectSessions 返回有效协调会话引用，客户端按可访问且未归档的 Session 目录筛选。projectArtifact 先根据所选项目校验归属，再执行现有摘要校验和输出限长读取。projectMaterial 分页列出快照目录的直接子项，并将所选文件预览为文本、位图或二进制文件头。每次读取都校验材料所属项目，预览路径不用于访问实时文件系统。这些读取不打开 Session，也不修改绑定或持久记录。

任务通过可选 `moduleSelection` 保存 `mode`、`modules` 和 `reason`。缺省为自动模式，先提供公共调查能力。自动选择时，运行上下文只重复当前模块和模式，保存的理由仍可通过 `security_capabilities` 查询。手动选择的理由保留在上下文中。活动内置清单包含 `reverse.android`、`reverse.native`、`web`、`iot` 和 `pentest`；手动选择只由操作者修改。新的分析选择会拒绝历史 `mining` 描述符。使用该 ID 的已有记录仍可解码和冷读取，但 controller、journal、提示、恢复和 provider 入口会用 `LEGACY_MINING_READ_ONLY` 拒绝所有修改或执行；新 mining 工作统一使用 Mining v2。`web` 与 `pentest` 都会启用 `security-kali` 渗透测试方法；逆向模块不新增任何 Kali 关联。活动专用技能按 Agent 注册。第一次任务请求前，Host 提供 security-investigation；选中模块后，其入口方法在下一次请求前提供。其他方法仍按需加载。已记录的 security-method 指令复用仍保留的显式加载或成功工具加载，可从日志重放恢复，正文被压缩移除后才重新加载。模块选择同时约束专用工具和通用 provider 观察，不授予角色或执行审批。未知文件先使用公共身份检查，再选择模块。使用 `security_scope` 的 `asset` 类型读取已导入材料，使用 `engagement` 读取任务；未知类型会报错，不会返回空页。

`securityWorkbench.analysisModules` 与 `securityWorkbench.taskDefinitions` 是普通分析扩展使用的可撤销注册表。插件在同一个 `ctx.effect()` 中按依赖顺序注册模块描述符、具体 provider 和任务定义，并按相反顺序撤销。模块描述符声明稳定 ID、版本、依赖、入口方法、工具、脚本、provider 操作以及客户端回退文案。任务定义保留固定的 Workbench 角色，同时增加工具和带 JSON 输入、输出 schema 的有序命名步骤。可执行步骤把已校验输入映射为一次静态 provider 观察，并适配已校验的 JSON 输出；`security_analysis_step` 固定资产与环境，拒绝动态或可编程操作，并且只提交标准证据记录。扩展不能通过该路径创建发现、复核或报告。`security_capabilities` 与 `WorkbenchConfiguration` 从注册表生成活动模块和任务描述符。卸载后，新任务发现不再包含这些贡献；已持久化的开放 ID 仍可解码，不可用选择继续在客户端显示。

`reverse.native` 模块的内置工具 `security_wasm` 只读解析已导入的 WebAssembly 核心模块，无需安装程序或执行样本。`overview` 列出导入导出，`functions` 区分模块函数索引和本地函数体序号。`calls` 和 `instructions` 接受含导入项的 `functionIndex`，间接调用目标保持未知。`nextItemOffset` 读取已保存的页内记录，`nextQueryOffset` 继续原查询。

`security_apk inventory` 返回有界 APK 成员清单；`security_jadx manifest` 解析 JADX 解码后的普通 XML。`security_analysis` 对同一资产已保存的适配器证据执行固定的 Android 指纹、API、Kotlin 名称及原生分诊分析，接收证据 ID，不接收可执行文件路径。健康适配器直接调用；缺少依赖时在原环境中配置后回到适配器。未覆盖操作可在既有角色、模块、任务、沙箱和审批规则下使用既有脚本或 Shell。Kotlin 候选不会重命名样本，部分反编译保留失败和不完整状态。上游固定版本及排除项见[适配审查](resources/skills/sources.md)。

`security_jadx callgraph` 使用 JADX 的 `--call-graph json` 和 JSON 方法输出，保留完整方法签名与源码位置；上游调用图排除未解析的外部调用，也不提供调用点偏移。`security_analysis android-callchain` 与 `native-xref-paths` 接受已保存的证据 ID、完整方法签名或十六进制起点、`direction`（`callers`／`callees`）和正整数 `maxDepth`。原生路径消费 radare2 函数范围及引用，区分调用、跳转和数据引用。结果保留每条边的证据、循环、待补证据与采集限制；每个节点只返回一条发现路径，不代表所有路径或运行时可达性。图分析不执行目标，也不接受命令。

操作者通过 `skillUsage` 读取任务历史绑定会话中已提交的技能目录、模型成功读取、用户显式注入和读取失败记录。统计包含会话 ID、指令呈现内容哈希和事件位置，排除分叉继承前缀，重新加载不增加计数。缺失日志和无法确定历史任务归属的记录保持可见。即使没有额外上下文，任务上下文消息仍记录任务身份。读取技能不代表已遵循；后续工具调用或发现不会仅因时间顺序而归因给技能。

`projectMaterialDocument` 校验项目资产及其确切的快照成员，返回不可变的文本、光栅图片、PDF 或二进制前缀及制品摘要。Office 转换使用可选的 `officeKit` 服务，按队列调度延迟读取并限制字节数。接口不接受宿主路径、不提供写入操作，也不创建 Session。

归档主会话会软删除安全任务；删除或恢复任务也会同步主会话的归档状态。归档子会话不会删除任务。恢复后分析保持暂停。跨存储失败会报告已提交状态并允许重试；已被取代的请求不能覆盖较新的操作。启动时不自动修正历史状态差异。

`followProjects()` 从首帧起推送完整任务目录，包含已归档的项目。客户端通过同一订阅接收 `manageProject()` 产生的项目变更。各项摘要根据 Session、执行、委派和已提交记录给出运行、暂停、中断及审批状态。

-----

<a id="use-this-package"></a>
## 使用

将 `security_help` 描述的对象直接传给 `security_command`。每次更新都包含独立的 `operationId`、当前修订号 `expectedRevision` 和一个 `action` 对象。仅在原样重试时复用操作 ID。修订冲突后，先读取 `security_scope` 再判断是否仍需更新。用此方式提交检查点时，复核流程保留传入的操作 ID 和修订号。

任务有多个交付项时，先读原始请求和材料，再用 `security_command` 的 `requirements` 动作一次登记清单。每项包含稳定的 `key`、标题、资产、阶段、验收条件、`required` 和前置项键 `dependsOn`。请求中列出编号交付项或选定文件中的编号章节时，保留已记录请求或读取结果中的原文及键。继续采集前须登记识别出的全部必答项。范围有歧义时由协调者判断。复核依据原文、各项验收条件和对应证据。单目标任务无需登记清单即可直接提交成果。

通过 `security_scope` 查看前置项。独立项可并行。`check` 会拒绝创建与清单项的资产、标题、验收条件和前置项集合均相同的检查。委派须绑定检查项。重试前先记录处理意见和原因，再提供新证据、修订问题、验收条件或发现，或更换执行者角色或任务。

相同输入连续校验失败达到 `analysisReviewFailures` 次时，先修正输入再调用。同一文件连续编辑未命中或匹配多处时，重新读取后再编辑。明确要求独立完成时，原生读取会排除可识别的早期分析成果，用户点名的文件除外。使用当前分析目录保存产物。这项限制无法隔离 Shell 访问。读过的历史成果会标记为待复核。

用 `security_progress` 和原 `requirement` 键更新分项。`working` 和 `blocked` 保存 `summary` 与 `next`，下游项继续等待。未提供来源时保留当前未完成分项的上次引用。没有新证据仍继续时，用 `reassessment` 说明原假设和可能的反例并调整 `next`，或标明阻塞。定期复盘按新增来源和分项状态变化判断进展。仅改写摘要或下一步会保留停滞计数。校验未通过时会一并列出有问题的字段和限制，整次更新不落盘。

用 `passed` 或 `finish` 验收时，须显式引用该分项资产的证据。主工作区分项也接受通过 `import-member` 直接导入的文件证据。整题结果沿用同一范围。若本次 Session 中协调者的调用 ID 唯一对应一条已保存的 Provider 记录，可直接复用该记录。有多条时须用 `evidenceIds` 指定。原生调用和局部证据须说明 `coverage`。前台 Shell 须有成功且输出完整的执行记录，后台输出需另行核验工件。

用户中止本轮时，工作台取消该轮委派，保留已提交证据并撤回相关待送达通知。正常结束回合不取消后台作业。`delegationHandoffPercent` 默认保留最后 25% 的委派时间用于交接。超时、取消、失败或重启时，`handoff` 中保留子任务已提交的证据引用，协调者仍需审核。

`security_complete` 通过 `verdict`、`summary`、`results`（标题、精确结果、`toolCallIds`、`evidenceIds`）、`limitations` 保存已验证结果；面向漏洞的任务未记录发现时另附 `noFindingReason`。`verdict` 是对任务目标的一句话回答，置于报告开头。宿主提供版本与操作标识，并固定引用证据。每条结果应说明预期范围，以及哪项核验能排除错误或不完整的答案。必需位置仍有缺失或解释未经检验时，先保存检查点。已核实的结果无需预先保存检查点或发现。保存结论即可收尾调查，不会生成报告，也不追加模型收尾步骤。用户可在报告区生成报告，或在对话中明确要求生成。发布失败保留结果以便重试。结论与报告保留检查点和证据引用；仅写入本地 Markdown 文件不算提交结果。

每条清单结果都要标明原 `requirement` 键。提交失败后修正结果，将 `evidenceIds` 和 `toolCallIds` 都设为空数组，即可复用该项已验收的证据。仅在需要改变验收结论时使用 `reopen`，它会撤销下游验收和当前整体完成状态。

在已启用复核插件且符合条件的会话中，默认的 `/review-method local` 检查引用记录、产物完整性和已记录的执行状态，也适用于单目标任务。它无法判断引用的测试是否覆盖任务目标，也无法确认测试假设是否成立。证据只覆盖部分范围时，在分项的 `coverage` 中注明范围，单目标任务用 `limitations` 说明。失败的调用不能作为本地验收依据。`/review-method combined` 采用相同的最终校验，仅对关键前提使用模型复核。这两种方式都会在 `limitations` 开头注明最终结果未自动复核，提示与原说明合计不得超过 3,000 字符。

`/review-method model` 由插件调用独立模型进行最终复核。无论选择哪种方式或是否加载复核插件，提交时都须满足引用有效、全部必答项已通过且有对应结果的要求。校验期间切换复核方式需重新提交。重启任务时分别保留复核方式与 Advisor 设置。

通过 `security_capabilities kind:scripts` 发现内置脚本；使用 `scriptIds` 和 `details` 获取调用参考。工具发现保留未启用模块中的候选并说明模块前置条件，不会开启执行权限。适配器接受任务环境内的单次 `environmentId` 选择，并保留固定绑定。`security_environment cached:true` 读取已有观察而不进行探测；未检查项仍保持未检查状态。操作员可通过 `manageProject` 的 `add-environments` 为已有项目追加已配置环境。

`environmentConfigurationPath` 是可选的操作员 JSON 文件绝对路径。文件中的环境替换同 ID 的部署声明，其他环境保留。相对 `cwd` 以 JSON 所在目录解析。文件不存在时不添加配置，声明无效时启动失败。可选的 `defaultEnvironmentIds` 仅在配置了 `taskIntake` 时替换接入默认值。文件不改变预算、演进设置、数据根或工具安装文件。环境 provider 热重载会停止自身操作并清理自有容器，工作台、报告和其他环境继续可用。完整工作台卸载会取消自有 Job，并在关闭存储前保存最终活动状态。只读 `followSessionView` Remote 接收已授权的 `sessionId`，不会激活 Agent。

可选的 `taskContext` 包含 `background` 和独立可选的 `authorization` 声明（`basis`、`scope`、`allowedActions`、`restrictions`，以及可选的毫秒时间戳 `expiresAt`）。仅启用授权声明时要求四个文字字段完整。声明是用户填写的信息，不代表已核验权限；它不登记资产，也不替代执行审批、角色、有效期或次数检查。缺少此字段的旧任务保持不变。

工作区资源设置保存默认值，新任务复制为独立快照。创建时省略 `taskContext` 表示继承默认值，传入 `null` 表示本次不使用。更新时省略表示保留原值，传入 `null` 表示清除。仅经过认证的操作者接口可编辑声明。完整摘要不得超过 `taskContextMaxBytes`（默认 4096 UTF-8 字节）；超限拒绝保存，不截断，也不调用模型整理。

安全插件以来源为 `security-task-context` 的 `user/message` 记录快照。Session 投影保存最新快照及其是否被压缩移除。内容未变且仍保留时，进度或修订更新不重复追加；修改、到期、清除、切换任务和压缩移除后追加替代快照。安全分析模式在首发准备阶段、提示词接入前复制工作区默认值。历史摘要仍消耗输入 token，模型仍可能询问缺失、冲突或超出范围的信息。

在专用 `dsh` profile 中使用 [security-profile](../security-profile/README.zh.md)，添加 [security-web-profile](../security-web-profile/README.zh.md) 即可打开会话内工作台。默认通用 profile 不加载这些组合。

分析支持逆向、Web 与 IoT。Agent 根据目标、已观察的材料内容和可用环境自主选择并组合方法，会话工具偏好优先使用经过检查的适配器。`security_scope` 资产摘要投影已保存的 `assetKind`、文件 `format` 或 Web 的 `origin`、`pathPrefix` 和 `environmentId`。未知文件可使用内置 `binary.identity`；`header.packetCapture` 仅观察 PCAP/PCAPNG 魔数，不确认报文有效性。源码目录先列举再按需读取，可用工具无法检查的二进制成员需要单独导入为文件。`security_capabilities` 的工具摘要包含技能引用，并在已有集合之外提供可交叉使用的 `reverse`、`iot` 与 `pentest` 集合。只检测当前问题所需的外部工具。在 `checkpoint.reason` 保存简短的材料与方法选择依据，`summary` 保存观察，`next` 保存后续工作；实际执行以调用记录和证据为准。这些投影与观察使用已有记录和已记录的工具结果。 任务中的适配器按实际调用规则选择环境。分别查看模块开关、缺少的配置和已有探测状态。未检查时可针对所需依赖调用 `security_environment`。发现工具不会自动安装、探测或启用它。

使用已提供的 `security-investigation` 和所选入口方法，再通过 `skill` 按材料与问题补充 `security-web`、`security-firmware`、`security-android`、`security-iot-offline`、`security-kali` 和 `security-cve-mining`。这些 [skill（技能）方法](src/methods.ts) 指导根据证据提出假设、设计可区分假设的检查、选择工具和限定委派范围。要求完整枚举鉴权机制时，使用现有 checks 记录样本和入口范围、证据及未决问题。报告区分已检查、未检查和无法检查的范围，不把正常鉴权机制当作漏洞发现。Web 调查追踪身份、输入和处理入口；固件调查连接提取组件与可达的使用方；Android 调查区分 APK/DEX/JAR 检查与明确选择的 adb 设备观察。无法访问设备时，设备行为保持未验证，不妨碍有价值的静态工作。`security-kali` 面向经操作者管理的 Kali 环境编排授权渗透测试：[入口正文](resources/skills/kali.md) 从 [resources/skills/kali/](resources/skills/kali/) 选择场景 playbook 与工具选型指南，坚持范围优先的风险门，并把二进制问题路由回逆向模块。技能可通过既有 Shell 和权限流程按需补齐依赖；加载技能本身不会安装工具或授予权限：现有角色检查、项目范围和执行审批仍决定执行权限。

1. 在已配置工作区的 Web 对话中描述任务，或创建项目并指定目标和已配置环境。从部署的 `importRoots` 导入 PE、ELF、APK、DEX、JAR 文件，或不可变源码文件或目录。
2. 根据每项资产的研究问题选择下一步分析和 provider。APK 导入会分别测量 DEX 和 native 库，并保存父子关系。
3. 检查环境健康状态。在 `environments[].tools` 配置可执行文件；工具已安装不代表目标当前可访问。
4. 使用实现材料评估假设。需要运行验证时，准备包含目标、脚本、预期观察、影响、时限及清理方式的计划。
5. 在工作台检查并批准不可变计划。停止或撤销会阻止新执行，并等待活动 provider 清理。中断的检查必须先核对再重试。

内置[分析脚本库](src/analysis-scripts.ts) 将可复用文件保存在 `resources/analysis-scripts/{tshark,mqtt,dynamic,reverse}/`。编写新分析代码前，加载 `security-packet-analysis`、`security-mqtt` 或 `security-dynamic` 获取分析思路、绝对资源目录、参数和示例。离线 Python 脚本使用明确选择的 TShark 可执行文件读取 pcap/pcapng，保留 MQTT 消息边界和重组信息，并返回有界 JSON，包含输入与脚本摘要、工具版本、参数和不完整原因。时间、帧数、解码字节和结果字节上限均为必填参数。输出路径必须是尚不存在的绝对路径，结果保存在任务的 `outputs/` 中。动态 `prepare.py` 在任务的 `scripts/` 中生成参数化 JavaScript，交给现有不可变 Frida 验证计划；准备工具不会附加进程。模板观察原生模块或导出函数，达到事件上限时证据标记为不完整。内置资源保持不变。脚本运行在本机 Host；不提供在线 MQTT、Android Java 模板或自定义目录导入。`scriptCatalog` 支持无需选择项目或环境的只读浏览。

`security-native` 按需链接 [PE 辅助工具](resources/skills/pe.md)，支持批量换算 VA/RVA/文件偏移和执行显式等长补丁清单。所选 Host Python 必须安装 `pefile`。补丁在创建新输出目录前检查输入摘要、预期字节和无重叠的映射范围，再计算 PE checksum 并保存详细报告。简短回执让后续工作复用结果，无需重复采集证据。字节检查不代表调用约定或运行行为正确；xref 由现有适配器提供。

自动 Web 任务入口先使用会话与工作区共同限定的本次配置，再依次使用操作者保存的工作区资源、`taskIntake.workspaces` 精确条目（`cwd`、`environmentIds`），或未匹配工作区的 `taskIntake.defaultEnvironmentIds`。`taskIntake.maxAttempts` 提供尝试上限。选中 `security` 模式后，首条已认证提示词入队前创建并关联一个工作区任务；环境缺失或不可用、尝试上限缺失时拒绝发送，不调用模型。重复准备复用原关联。普通模式不创建任务。任务在创建时固定工作目录、环境 ID、尝试上限与可选上下文。授权缺失或过期时保持原状态，提及 URL 不会登记目标。任务打开或运行时，工作区文件同步为不可变材料。内部消息和委派 Session 不能初始化任务；已有绑定和用户主动退出的状态都会保留。安全 profile 为未匹配的工作区选择 `local`。CLI 入口仍需显式创建项目。未注册模式投影的旧组合保留工具触发入口与 IP 字面量目标登记，新模式会话不走该路径。创建不会批准执行。

首次发送配置按 Session 与工作区保存在 `security_workspace_intake_v2`，独立于工作区默认值。配置保存和首次创建按 Session 串行执行，关联后拒绝修改首次配置。空覆盖值恢复工作区默认值，不切换模式。创建复制选中的模式、模块和上下文；重新开始复制当前任务。旧工作区配置域不自动导入。

工作区任务保留固定来源目录、轻量工作区目标和主 Session 身份。创建、打开和恢复任务均不扫描或复制源码树。原生 read、glob、grep 和 shell 工具遵守已有 DSH 权限。`import-member` 接受工作区目标和精确的文件相对路径，按需导入单个文件供适配器分析；路径越界及指向工作区外的链接均被拒绝。已导入源码的成员使用保存的字节。任务浏览入口打开原生工作区文件页，不创建后台材料监听器。

用户也可通过 `/security` 查看状态，或通过 `/security <JSON command>` 提交相同的修订检查命令。调用 `security_help` 时，用 `action` 查看单个命令的 schema，或用 `experience` 展开[研究笔记](#research-notebook)中介绍的经验提示。两者都省略时返回完整命令 schema。静态采集回执包含可用于后续命令的当前修订号；发生并发修改时仍需刷新。模型不能批准计划或共享经验。普通命令必须携带稳定的操作 ID 和已观察修订号；停止与撤销只减少执行权限，因此接受较旧修订号。

专用只读工具接收已导入文件的 assetId 和语义参数；[适配器目录](src/tool-adapter-catalog.ts)定义操作。调用通过 AnalysisProvider 进入 controller.observe，保留角色、项目范围、租约和证据。模型只能选择任务授权的环境，不能指定可执行文件。证据保存与分页按完整 JSON 的 UTF-8 字节数保留连续条目，计入分隔符和游标。首次查询未加筛选且结果为空时，回执可列出同一模块和环境中支持相同操作、当前角色可用的其他适配器及其就绪状态，不额外探测或执行。可按操作名搜索 `security_capabilities`。原生分析方法说明各工具的适用场景。radare2 可查看文件元数据和局部反汇编，r2ghidra 插件可反编译单个函数，Ghidra Headless 可复用同一分析项目，查询相关函数和交叉引用。ADB 设备与包查询、Wi-Fi/BLE 离线分析使用各自既有 provider。配置与环境支持见 [Provider 设计](#provider-design)；Shell 和 security_static 继续可用。

继续对话时，Agent 会看到权限范围内最近使用的文件、相关二进制和适配器证据 ID、覆盖状态，以及适用于当前问题的已配置工具。需要补充细节时，先用 `security_evidence` 读取原始记录，再决定是否换用其他后端。`file`、`strings`、`readelf`、`nm` 和 `apk` 专用入口会在同一会话内复用相同请求最近一次完整的静态清单。文件资产、参数和解析后的执行环境都必须一致。最近一次失败或结果不完整时，系统会重新采集。复用页标有 `source: saved-evidence`，保留原证据 ID、环境和工具版本，执行次数不增加。工具更新或需要独立核验时，可以要求重新测量，Agent 会用新的调用 ID 传入 `fresh: true`。

调用 `security_r2ghidra` 时传入函数入口地址。适配器在独立 radare2 进程内分析该入口，将反编译器报告的错误保留为不完整证据。若标注使响应超限，而伪代码本身能完整放入结果页，模型会直接收到完整伪代码。反编译最多可采集制品字节上限允许的输出。重复保留标注会超限时优先保留伪代码，丢弃原始输出会标记证据不完整。函数超过采集上限时需分段反汇编。

对于未配置 `prefixArgs` 的 radare2/r2ghidra 安装，一致的 PE32/PE32+ 文件头会确定静态区间 `[ImageBase, ImageBase + SizeOfImage)`。反编译、反汇编与 `xrefs-from` 查询（包括 radare2 批量查询）会在查询前拒绝区间外地址，报告实测基址与排他上界，不猜测替代地址。区间内地址不保证映射到函数或节。`xrefs-to` 可引用外部目标；自定义启动器及未知或不一致的映像文件头不作此范围检查。

对于已适配工具，security_capabilities 提供专用接口及操作。指定 toolIds、details 和 native: true，可加载未覆盖操作或不支持环境的既有高级流程。security_environment 默认省略已适配工具的启动配置；native: true 返回实测启动配置，外部容器库存始终保留该信息。操作员库存保留完整安装信息。导入定义不能替换默认语义接口。既有 Provider 和 Shell 流程继续可用，不会静默切换执行环境。`security_environment` 在 `dynamicAnalysis` 中报告模块状态和验证计划要求。安装检查不会运行目标。本地 CDB 提供方会报告识别到的启动程序架构，在已知架构不匹配时阻止启动目标。

在工具箱接入操作者已经安装的工具和可选固定环境。当前客户端不下载软件包，也不构建工具镜像：本机工具来自操作者选择的可执行文件路径，Docker 工具来自已配置镜像或外部容器，并使用容器内命令名。`toolConfiguration.path` 保存 version 为 1 的 JSON：`installations` 依次以环境 ID、工具 ID 为键，`bindings` 将适配器绑定 ID 映射到环境 ID。每项安装包含 `command`、`prefixArgs` 和 `versionArgs`。`toolConfiguration.environmentId` 指定旧扁平文件所属本机环境；首次保存写入带版本格式。部署中的 `environments[].tools` 和 `toolAdapters.bindings` 提供默认值。保存比较修订版本并原子替换文件；检测失败不修改配置。运行中的操作保留安装快照。

部署安装与绑定无需 toolConfiguration 即可运行；可选文件保存操作员修改。bind 与 reset-binding 只更新路由。安装检查搜索 PATH、Windows Git 相邻的工具目录，本机环境 provider 配置的 `searchDirectories`，以及所选本机环境的 `discovery.searchDirs`。配置可写且修订未变化时，唯一通过验证的本机安装会自动保存；多个候选需要操作者选择。显式安装不会回退到其他命令。Python 模块使用所选解释器检查。发现过程不安装软件，也不选择分析方法：适配器提供能力，Skill 指导方法，模型最终决策。工具专用环境变量及非空 searchPaths 不作为配置来源；旧的空 searchPaths 仍可读取。

重新开始会归档当前轮次，并创建新的项目和 Session 标识。保留当前任务的目标、上下文、材料、环境、尝试上限、手动模块选择、封印模式、实际预设、模型、Advisor 开关与模式及持久化工具偏好，不继承对话历史、证据、发现、报告、派生知识与执行审批。不应用工作区默认值的修改，也不延长授权有效期。缺失环境时在停止旧任务前拒绝重启。已记录来源的本地材料重新读取，上传材料沿用已保存字节。旧材料必须明确确认复用已保存内容或提供替代路径，不根据文件名推测原始路径。目录导入排除 `.dsh/analysis`。既有工作区文件和历史记录保留。新会话等待用户发送消息；重复请求同一次重启返回已预留的目标。受管理靶场目标需要重新创建后再开始。

托管 Docker 检测、静态适配调用和挖掘计划执行都先确认环境就绪：本数据根上一次 Host 生命周期遗留且仍运行所配置镜像的容器会被接管；镜像不一致的遗留容器被移除；被 kill 的自有容器原地重启，不阻断下一次执行；Docker 已不认识的自有容器则被新容器替换。容器带有 `dsh.security.environment` 与 `dsh.security.owner` 标签；owner 标签把接管范围限定在本部署内，不会碰其他安装的容器，无标签的遗留容器仍归操作者处理。全程不拉取镜像。Docker 安装项填写容器内可执行文件，docker 填写 Host 启动程序。输入和生成文件使用挂载到 /dsh-inputs 的私有运行目录，执行后清理。步骤取消仍会 kill 自有容器；下一次获准执行会重新启动它。停止操作删除自有容器；已被外部删除的容器只遗忘记录不报错。这些静态适配器不支持外部容器、Android 设备或 SSH；ADB 使用自己的设备路由。配置和检测不安装或更新软件。

toolAdapters 的 maxItems、maxInstructions、maxPackets 和 graceMs 默认分别为 1000、200、1000 和 3000。采集还受 maxDurationMs 和 maxOutputBytes 限制，modelResultBytes 限制每次完整响应。输出保留语义条目、地址或源码位置、有界原始输出、诊断和完整性。security_evidence(evidenceId, itemOffset, itemLimit) 读取已保存条目，不重新执行工具；字节分页可读取保留的原始诊断。达到数据包上限或使用显示过滤器时保守标记不完整。成功的空结果、解析失败、部分反编译、截断、超时和取消分别保留。

使用 `security_evidence` 的 `itemField` 读取长文本字段，`itemOffset` 从 0 开始，默认值为 0。单条记录过大时，`textField` 可提示可读字段。使用从 1 开始的 `startLine` 和 `lineCount` 选择范围。指定 `itemMatch` 时只计入包含该字面量的行。结果保留原行号，按相同条件从 `nextLine` 续读。游标为空表示所选文本已读完，原始采集的完整性标记不变。单行超出响应上限时可按原始字节读取。

`security_evidence(evidenceId, exportItems: { offset, limit })` 通过 Session 的文件系统及文件策略，在其分析目录下创建有界 JSON 输入。脚本可直接加载 `items`，无需抄写地址或长度。数字字面量保留原始数字位；读取大整数时应使用保持整数精度的解析器。文件和回执标明源工件与输入哈希、采集完整性及选定范围。选中全部已保留条目不代表不完整的采集变得完整。导出不会覆盖文件；内容相同的副本可复用，被修改的副本则报错。条目数和文件大小超限时拒绝导出，不裁剪内容。导出文件应作为只读输入使用。复制证据不等于验证解释、重建实现或排除结论。

适配调用由 provider 定义工具身份，以 sessionId 和 callId 去重。版本检测、启动程序、证据读取及结果恢复不增加分析执行次数。证据提交后幂等关联活动记录。已确认表示工具身份确定，与执行是否成功无关；旧 Shell 推测仍标记为未验证，历史记录保留原值。统计按研究方向和 Session 归属，与普通聊天工具次数分别计算。

<a id="configure-analysis-providers"></a>
### 配置分析 provider

原始观察已足以解释矛盾时，协调器可以直接引用它。结果不完整时会提示覆盖范围有限。一次成功的前台命令中，若同一输入标签对应不同输出，系统会提示核对行号和控制条件。检查支持两侧留白的箭头和含 `input`、`output` 的逐行 JSON，仅作提示。在保存检查点时填写 `correction`，即可在同一次写入中更正已有解释。用 `{judgmentId}` 或 `{checkpointId, updatedAt}` 指定目标，版本取自回执或交接记录。在 `reason` 写明冲突，在 `summary` 写明新解释或仍有的不确定性，并附上来源。依赖旧判断的结论会标记为待更新。有未解决的问题时，可将原始证据交给顾问独立评估。

命令、静态观察和适配器失败保留系统错误码。ENOENT 表示路径不存在，EACCES/EPERM 表示权限拒绝，ENOEXEC 表示可执行格式不支持；恢复建议不会根据文字猜测杀软或网络原因。未知失败按原样传播。`security_help` 说明已保存证据 ID 与原生工具／源码引用；失败和不完整观察不等同于分析完成。

适配器参数不受支持时，错误会列出所有被拒绝的字段、所选操作允许的字段，以及同一适配器中接收这些字段的操作。无参数操作会明确要求空对象。请求在选择安装配置或执行之前停止；应修正字段或明确选择所需操作。这些提示不会修改操作，也不验证分析结果。

`security_radare2` 支持 `operation: batch`，`queries` 包含固定操作及可选的 address/count、JSON 字面子串 filter、offset 和 limit。一次调用最多初始化一次 r2，所需分析只执行一次。各查询保留 total、nextOffset、选中记录和独立错误；原始输出仍保存在证据中。PE 镜像地址校验仅使越界的子查询失败，其余查询照常执行并保留原索引。offset 在过滤后生效。读取已存证据分页不会重新运行 r2；采集截断仍需缩小查询，有续页不代表结果完整。

可选插件 `@deepseek-ai/dsh-experimental-security-analysis/debugger` 注册 `debugger/run`，通过批准的计划在单次断点采集观察：本机 Windows PE 使用 CDB，托管 Linux Docker 的 ELF 使用 GDB/MI。参数选择 engine、breakpoint、argv 和定长 memory 区域，同时保留寄存器。执行使用不可变的已导入样本，并复用计划、审批、超时、证据和子进程归属管理。不支持任意命令或附加已有进程。CDB 架构须匹配样本，本机调试使用宿主用户权限。Frida trace 可用 capture 指定 ABI 参数索引、returnValue、带 enter/leave 时机的 memory 区域及 maxCalls；读取失败和事件上限会标记输出不完整。

将可选的[调试器工具包](resources/debugger-tools.json)导入操作者维护的目录，可显示 CDB 和 GDB 的发现指导。工具包将两种安装关联至 debugger provider，不选择执行环境，也不授予执行权限。

GDB 保持对 fork 子进程的调试控制并调度全部被调试进程，使调试器退出时能够终止所观察的进程族。调试时序仍可能影响并发程序，需要检查停止原因和原始进程事件。Linux 冒烟测试在实际 fork 后检查是否仍有样本进程运行，包括可执行文件已被删除的进程。

[Kali 调试镜像配方](resources/kali-debug.Dockerfile) 固定官方 amd64 基础镜像及直接依赖版本。显式构建后保留完整包清单，并把测得的不可变镜像 ID 配置为单独的托管环境。传递依赖由镜像和清单标识；滚动仓库后续重建不保证完全相同。现有外部容器不受影响。为任务启用调试前，先在管理器的网络、文件系统和能力限制下验证无害样本；能力可用不代表分析质量已经提升。

包分别导出 `./native`、`./offline`、`./web`、`./external-web`、`./laboratory`、`./environment`、`./frida`、`./android`、`./mining` 和 `./commands` 插件。[配置源码](src/index.ts) 定义制品、输出、时长、审批有效期和委派限制。仅允许已配置的本地、Docker 和 Android 环境；Docker 控制留在 Host。

Docker 环境通过 `externalContainer: { name, workdir }` 使用已有容器，不能同时设置 `image`。`workdir` 是容器内的绝对目录。Docker 安装项的 `prefixArgs` 选择本机或远程 context。外部容器支持清单检测、原生 Shell 调用和 `external-web` 请求；需要传输 Host 制品的 provider 会拒绝它们。生命周期与网络设置仍由操作者管理；DSH 不挂载宿主文件，也不在取消或释放时停止容器。取消仅等待宿主 Docker 客户端退出，远程进程是否完成仍未确认。清单返回宿主可执行文件及完整启动参数，同时单独保留容器安装信息。项目注册了回环 HTTP 靶机时，就绪的 docker 清单附带 `targetChecks`：每个靶机一条实测观察，当某个运行时推导的候选地址（原 origin、host 网关名、容器实测默认网关，均从容器内探测）有响应时记录可用的 `reachableAs` origin，否则如实标注 `unreachable` 或 `unknown`，绝不猜测地址。local 环境可声明 `discovery: { searchDirs }` 指定绝对宿主目录，清单检测时未显式声明的目录工具也会在这些目录中查找。[部署指南](../../../docs/user/guide/security-analysis.zh.md#external-docker-containers)说明配置与命令行管理方式。

Frida 通过 Harness subprocess 使用官方 Python bindings，需要配置已安装 Frida 的 Python。attach 请求明确 PID、名称和启动身份；helper 还核对可执行文件哈希或 Android 包身份。自定义脚本与 spawn 必须属于验证阶段。helper 卸载脚本并 detach，只终止自己启动的进程。配置带哈希的 Java bridge bundle 后，可用 `javaBridge: true` 在批准前拼入脚本；应先用 `frida-compile` 和 `frida-java-bridge` 打包[入口源码](resources/java_bridge_entry.js)，再配置路径、哈希及版本。批准的制品保存最终脚本字节。

JADX 接受 APK/DEX，并明确标记不完整反编译。adb 只操作指定设备，暴露固定的包和设备查询。Android 验证会先核对已安装的 base APK。root、Frida server/Gadget、USB 授权及版本兼容仍由用户准备。可登记 `fastboot`、`john` 的版本参数以检查安装情况；其设备写入或审计操作没有执行 provider。

`security_ghidra_headless` 无需 GUI 或 GhidraMCP 即可提供[固定只读操作](src/tool-adapter-catalog.ts)。其 `ghidra-headless` 安装项选择绝对 Java 可执行路径和固定 Ghidra 启动前缀。检测读取发行版的真实版本，并按其要求检查所选 JDK；Java 版本单独报告。分析使用内置 Java 代码和字面参数，导入不可变样本，并在保存观察前检查 SHA-256 和 Ghidra 版本。

`toolAdapters.ghidraHeadless` 控制 `cacheDirectory`、`maxHeapMb`、`maxCpu`、`analysisTimeoutSeconds`、`decompileTimeoutSeconds`、`sessionIdleTimeoutMs`、`maxSessions` 和 `protocolPollIntervalMs`。本机的相对缓存目录位于工作区内。受管 Docker 将相对缓存按环境保存在可写交换挂载内，容器中对应 `/dsh-inputs`。绝对缓存目录须指向该挂载下的宿主路径。用同一不可变镜像启动的新容器可以重开已保存的项目。Ghidra 项目路径不能包含名称以点开头的目录。常驻会话按样本、环境、所选发行版与 JDK、内置脚本及分析设置隔离。同一会话中的查询串行执行，并复用 Program 和反编译器。空闲到期、容量淘汰、安装变更和 provider 关闭都会关闭所拥有的会话并等待进程退出。取消正在执行的查询会关闭对应会话；取消排队查询不会中断其他查询。

接入已有本机安装时，在工具箱选择 Ghidra 发行目录和 JDK 目录。检测会用该 JDK 运行内置探针。采用已验证的组合后才保存启动路径。`pnpm security:doctor --json ghidra-headless` 输出选定安装的检测结果。 探针检查安装和 JDK。要验证脚本编译、查询和项目重开，请将 `DSH_GHIDRA_HEADLESS_DIR` 设为发行目录、`DSH_GHIDRA_HEADLESS_JAVA` 设为 Java 可执行文件路径，再运行 `pnpm run test:e2e packages/experimental/security-analysis/tests/ghidra-headless.e2e.ts`。

独占项目租约持续到进程清理结束。只有分析成功且进程正常退出后才发布可复用的磁盘缓存；尚未保存的活动项目仍显示占用。缓存删除拒绝操作已有租约的项目。完整项目重新打开时不重复自动分析。中断的导入会清除，不完整分析在已保存证据中明确标记。已停止 Host 遗留的租约需要操作者核对后才能复用。

工具箱逐项标记损坏的缓存。确认归属且未被占用的条目可删除，之后重新查询即可重建。无法核实归属或占用状态的条目需人工核对。删除项目缓存仍可读取原证据。

可选 `analysis` 参数选择导入和预处理设置；后续调用应重复传入相同设置以复用该分析。`analysis.import.format` 支持 `auto`、`raw`、`dos-com` 和 `gamecube-dol`。自动导入允许指定 Ghidra `languageId` 及配套的 `compilerSpecId`；裸二进制必须同时指定这两项，以及十六进制 `baseAddress` 和 `entryAddress`。COM 使用 16 位实模式布局；DOL 先校验节范围，再建立 PowerPC 映射。`disabledAnalyzers` 指定已安装的自动分析器名称，`seeds` 提供已知函数、代码或标签地址。未知分析器、冲突设置和无效映射会明确失败。[配置校验器](src/ghidra-analysis-profile.ts) 定义可接受的输入。

`analysis.corrections` 显式启用 `noReturn`、MIPS O32 的 `mipsSoftFloat` 或 RV32 的 `riscvAbi: "ilp32"`；默认全部关闭。修正仅影响 DSH 所有的分析数据库，结果记录在身份查询证据中，不修改可执行文件字节或外部 Ghidra 项目。架构修正会拒绝不兼容的程序。原始观察保留会话标识、复用状态、生效配置和进程诊断。MIPS 与 RISC-V 辅助代码附带上游 REA 许可证和来源说明。

[内置脚本清单](src/ghidra-scripts.ts) 标明安装探针、首次导入的准备和修正脚本，以及常驻查询脚本。修正脚本执行成功时，实际修改的函数数也可能为零。Ghidra 回执区分复用常驻会话、重开磁盘项目和读取已保存证据。使用 `nextItemOffset` 调用 `security_evidence` 继续读已保存的条目，使用 `nextQueryOffset` 及相同 Ghidra 操作和分析设置采集下一页。旧证据缺少的字段显示为未知。查询地址位于函数或指令内部时，错误回执会给出已知的起始地址，供下一次调用使用。

<a id="tool-inventory-and-acceptance"></a>
### 工具清单与验收

Playwright MCP 工具支持交互式 Web 工作流，包括表单登录、页面跳转，以及重复使用当前活动 Session 的 Cookie。选中 Web 模块后，协调者和 Web 分析员可使用明确列出的页面操作工具；其他角色不能执行。任意 JavaScript、上传、浏览器安装及未识别的上游工具不在其中。即使绕过模型工具发现直接调用，执行守卫仍检查权限。配置见[登录指南](../../../docs/user/guide/security-analysis.zh.md#browser-login)。

浏览器调用计入已核实的 Playwright 调用次数，并响应项目取消。通过 `security_capture_analysis` 列出已提交调用，将选定观察保存到分配的资产；活动条目关联生成的不可变证据。采集保留日志文本和附件引用，不读取浏览器输出文件。证据仍为不完整的辅助观察，目标关联由分析员声明；它不批准验证，也不证明漏洞。表单值和页面内容遵循普通 Session 日志规则；敏感凭据需要避开模型和工具输入时，应在有窗口的浏览器中手动输入。浏览器流量使用 Host 网络，不继承 `external-web` 的 origin/IP 约束和凭据存储。

Host 与 CLI 的工具检查共用可执行文件发现、依赖排序和探测解析。仅在候选程序不存在时继续发现。选定程序的查询失败、超时、空响应或无效 JSON 会报告错误，不尝试其他安装；失败的检查不会保存配置。Python 身份包含解释器位置、环境前缀及 pip 可用性。

要复验 Kali ELF 反编译，在受管 Docker 环境安装 `kali-reverse`，将 `DSH_KALI_REVERSE_ENV_FILE` 设为安装器更新的环境文件路径。文件中有多个受管逆向环境时，用 `DSH_KALI_REVERSE_ENV_ID` 指定其中一个。运行 `pnpm run test:e2e packages/experimental/security-analysis/tests/kali-ghidra.e2e.ts`。测试从已安装镜像先后创建两个隔离容器，核对保存项目重开前后同一函数的反编译结果。

| 工具 | 操作及影响 | 执行与清理 | 已验证组合 |
|---|---|---|---|
| 内置二进制检查 | 实测身份、有界十六进制和 ASCII/UTF-16LE 字符串 | 读取不可变制品；限制输出，不执行目标 | PE/ELF 头与字节分页 fixture |
| Ghidra headless | 九项只读查询、显式导入配置和分析修正 | 所选 Java、常驻会话、独占项目缓存和有界证据 | Windows 使用 Ghidra 12.2 和 Temurin 25.0.5 已验证同一会话的九项 PE 查询、缓存重开与清理、raw/COM/DOL 导入、重开后保留 no-return、MIPS O32 和 RV32 ilp32 修正，以及拒绝不兼容 JDK。linux/amd64 的 `kali-reverse` 配方从干净镜像安装 Ghidra 12.1.3 和 OpenJDK 25.0.4。ELF 身份、函数列表和反编译查询复用同一会话。新容器重开已保存的项目后，地址 `0x400078` 的函数仍返回 `0x2a`。 |
| Frida 17.24.3 | 进程、模块、导出枚举，trace，经批准的自定义脚本及 spawn | Python helper；配置时限及输出限额；卸载、detach、停止本任务创建的进程 | Windows 自有 Python：正常结束、取消、含 NUL 的定长内存与 UTF-8 runner 路径 |
| CDB / GDB | 单次断点、寄存器与定长内存 | 已批准的导入样本、有界子进程与自有目标终止 | Windows CDB x86 与托管 Kali GDB 18.1：无害样本、断点及超时；Windows x64 未验证 |
| radare2 / r2ghidra / TShark | 固定静态查询与离线抓包 | 有界子进程输出及已保存的语义证据 | Windows 本机微型 ELF 的身份/反汇编/反编译及空 PCAP；容器组合未验证 |
| JADX | APK/DEX 反编译、源码及资源提取 | 受管理子进程；限制输出并清理临时目录 | Windows 本机 CLI 读取有效空 DEX/APK；部分源码失败由 fixture 覆盖 |
| Docker 29.7.2 | 启动、检查、停止本任务拥有的环境 | 固定镜像摘要、资源限制、无网络、移除自有容器 | 本机 Docker Desktop 与已有离线镜像：并发启动互斥、ELF 的 strings/readelf/objdump/nm 查询、暂存文件清理和容器移除 |
| binwalk / ubi_reader / unsquashfs | 固件签名扫描，UBI/UBIFS 与 SquashFS 提取 | 经环境已注册工具执行原生命令；切出产物为不可信派生数据 | 已内置目录定义与工具箱镜像配方；提取组合未验证 |
| adb | 所选设备状态、包列表/详情、base APK 身份读取 | 固定 argv 子进程调用；不接受任意 shell 命令 | 没有连接的 Android 设备；未验证 |
| fastboot / john | 版本登记；受管工具箱内进行固定 John yescrypt 验收 | 操作者查询与隔离测试向量检测 | 设备写入与密码审计 provider 尚不可用 |
| cppcheck | 作为已批准构建步骤对挖掘源码执行一次有界静态分析 | 挖掘 provider 构建步骤；告警只是线索，不是发现 | 已内置工具箱镜像配方；组合未验证 |

<a id="roles-tasks-and-tool-management"></a>
### 角色、任务和工具管理

工具箱将可共享定义、环境安装配置和实测结果分开管理。`toolCatalogPath` 指定保存 version-1 工具包数组的绝对 JSON 路径；源码启动器使用 `.dsh/security-tool-packs.json`。工具包支持 CLI 命令、导入名与发行包名分开的 Python 模块、JSON 插件查询、既有 provider 引用、自由标签、工具集合、依赖、用法说明与技能引用。导入预览校验引用、循环依赖和名称冲突，不执行命令；显式确认覆盖并检查修订版本后才原子写入。后续查询重新读取定义，进行中的检测保留已捕获的定义。`toolConfiguration` 指定旧本机配置所属的 `environmentId` 和带版本安装 JSON 的 `path`；现有 `.dsh/security-tools.json` 与 `environments[].tools`（包括自定义 ID）继续有效。页面保存安装配置要求有界检测成功，显式配置失败不会静默回退 PATH。当前客户端只接入已有安装，不展示共享软件包安装器。

| 角色 | 任务 | 可用分析能力 |
|---|---|---|
| `coordinator` | 规划、汇总与验证 | 领域工具、原生脚本、网页资料、jobs/goal/todo、可选的 `premise_check` 和 `advisor`；执行已批准的验证计划 |
| `reconnaissance` | `inventory` | 原生脚本、二进制身份/十六进制/字符串、Ghidra 清单、固定 adb 查询、环境检查、证据检索 |
| `reverse-analyst` | `surface`、`assessment`、`mining` | 原生脚本、二进制检查、只读 Ghidra 查询、JADX 和固定 adb 查询、环境检查、证据检索与公开资料研究 |
| `web-analyst` | `surface`、`assessment` | 原生脚本、已分配的 HTTP 证据、不可变源码读取/搜索、环境检查与公开资料研究 |
| `researcher` | `assessment` | 项目证据、已审核知识、公开网页搜索与读取；不能执行样本或调用静态 provider |
| `reviewer` | `review` | 指定资产的证据、知识检索与只读原生核查被引用的工作区源码；不能采集、访问网页、执行脚本或执行验证 |

角色过滤在子 preset 初始化后执行，涵盖继承的原生工具和子会话局部的 `structured_output` 报告工具。Reviewer Session 保留专属 `security_review` 工具及只读 `read`、`grep`、`glob` 工具，可直接核验被引用的函数与行号，不依赖记录的摘录；`canObserve` 仍禁止其采集工作台证据，写入、Shell 和作业工具仍被排除。

每个子 agent 使用 fresh Session，接收角色提示词及兼容任务。[提示词与权限定义](src/workbench/roles.ts) 要求明确单一资产、问题、完成条件、时间/输出限额、证据引用、不确定性及下一步。每次工具执行都会检查角色，领域静态采集入口再次检查；仅隐藏 schema 不构成授权。子 agent 不能继续委派、执行计划、批准或共享。协调者依据报告提交候选记录。研究提示词禁止将私有样本内容发送到公共查询；尚未实现网络数据防泄漏机制。

协调者自行处理简短或紧密依赖的问题，在并行推进、节省上下文或独立检查足以抵偿交接成本时委派。Web 和逆向分析员可以直接解决小的公开知识缺口；较大的独立资料研究适合交给 `researcher`。`security_delegate.reason` 保存预期收益。每个委派保留问题、完成条件、原始项目和资产、研究方向、子会话地址及执行结果。`security_scope` 的 `kind: "delegation"` 返回有界摘要和详情；已记录的运行时上下文提示未处理工作。协调者通过 `delegation-disposition` 记录 `accepted`、`needs-more` 或 `rejected` 及理由。采纳报告不代表确认发现。`retryOf` 将新的有界任务关联到已终结任务，不恢复原子会话。

Job 负责取消并等待子任务清理。成功取得 job ID 只代表已派出，不代表完成；有效且未超限的报告在清理结束后才记为完成。停止或归档会取消活动委派并等待终结。Host 重启后，未完成委派标记为中断，不自动重跑。原始 Session 日志和证据仍可访问。历史 `binding.report` 摘要保持可读，不补造派工元数据；新报告归属于委派记录。

尚无发现记录时，reviewer 可以检查已有证据，并返回包含证据引用和不确定性的结构化报告。该报告既不创建发现，也不记录对发现的正式裁决。需要正式裁决时，协调者先保存带证据的疑似发现，再委派评审并传入 `findingId`；委派记录绑定该发现版本，子会话在任务数据中直接拿到发现 ID、哈希和标题，无需自行查找哈希。`security_review` 省略 `findingHash` 即评审绑定版本；若发现自派发后已变更，评审员不换哈希重试，而是用 `structured_output` 返回已核实的内容。未绑定发现的评审仍按 `security_scope` 读取的当前哈希提交。判定一经得出即先持久化评审，再写最终说明。`basis: runtime` 需要已完成的批准验证计划；`basis: static` 需要 `security_static` 采集的完整实现证据——原生 read 核验辅助判断，但不产生这类证据。临近委派截止时，Host 会插话提醒子会话先持久化再返回。`revise-finding` 接受可选的 `impact` 字段，仅在提供时更新；未提供时保留原值。

内置 `binary` provider 不需要外部安装。调用 `security_static`，设置 `provider: "binary"`、指定资产/环境及 `operation: "identity"`、`"hex"` 或 `"strings"`。身份查询接受 parameters "{}"，返回实测 SHA-256 和部分 PE/ELF 头字段。通过 assetId 选择已导入的单文件；源码快照和 parameters.path 在采集前被拒绝。协调者使用 security_help(action: "import") 和 action.kind 为 "import" 的 security_command 导入授权范围内的绝对文件路径；子分析者需向协调者请求导入。十六进制与字符串参数接受字节 `offset` 和 `length`；字符串还接受 `minLength` 与 `encoding`（`ascii` 或 `utf16le`，仅提取可打印 ASCII 字符）。省略长度时取输出预算的八分之一。分页结果保留偏移和不完整标记；跨页字符串需重叠查询。这些观察不能证明文件完全有效、入口可达或存在漏洞。

工具检测不保存安装选择，也不启动容器。结构化检查区分安装、兼容性、连接与目标就绪情况。操作者专用的 `SecurityToolInstallations` 服务继续为既有 CLI 与部署集成保留 `DSH_HOME/security/tool-installations` 下的共享账本，独立于项目存储，但当前工具箱不展示其软件包安装流程。已有账本与操作记录仍可读取。

受管 Kali 预览可能下载固定基础镜像，并使用自有临时容器解析软件包版本和哈希；随后移除该临时容器，不升级选中的运行环境。安装预览固定来源、哈希、命令、目标目录及所需确认；应用时接受已保存的计划和摘要。验证通过后，以版本检查发布项目工具选择。安装成功但发布失败时，`installed-unbound` 保留已测量的安装供核对处理。重新连接后仍可读取有界进度与日志；同一时间只有一个 Host 写入账本。

Windows 私有配方将工具本体及私有运行时放在所选根目录下。必要系统组件及已有外部 Kali 容器中的写入分别需要明确确认。托管 Docker 配方基于固定 Kali 镜像构建，并保存实测镜像身份。Kali 计划在执行前固定软件包版本与哈希；修复重装已核对的软件包，执行时不会解析滚动仓库中的更新版本。移除项目选择不会卸载软件。清理自有安装要求安装记录位于其记录的根目录下，并检查所有已记录项目引用；外部和系统安装不会被当作自有目录删除。支持的自动与手动选择见[配方实现](src/tool-installation-recipes.ts)。

### 解除封印与直接执行

操作者可以在任务页标题下方的按钮行解除封印。任务处于解封状态时，绑定该任务的每个会话——协调者与委派子会话——都会在自身作用域用直接执行契约遮蔽 harness 身份段与前后两段部署人格，契约因此成为系统提示词的开篇任务人格。直接执行人格是静态文本，系统提示词前缀缓存保持稳定；契约的授权范围单独枚举在 `security:unsealed-scope` 运行时上下文条目中逐轮刷新，因此中途导入材料或登记靶标不会扰动已缓存的前缀。范围内攻击工作直接交付，不加前言、免责或防御性重定向，操作者俚语路由到工作台检查。范围外请求保持既有的范围拒绝行为；计划、审批与证据规则不变。重新封印或归档即撤销遮蔽并恢复部署人格；开关随任务记录写入日志并跨重启保留。

工作台在每个插件实例初始化时原样读取一次 [resources/prompts/unsealed.md](resources/prompts/unsealed.md)。发布包包含此 Markdown 资源；修改文件后，重启使用该文件的 Host 即可生效，无需生成步骤。资源无法读取或仅含空白内容时会阻止初始化；不要求任何章节标题或固定文本。组装后的提示词仍对模型可见并写入会话日志。

### 证据与恢复

工具步骤内全部调用报错和前台 Shell 命令未成功分别计数。连续达到 `analysisReviewFailures` 次时各提示一次，同类操作成功后重新计数。中间的读取和定期复盘保留 Shell 失败次数。协调者每经过 `analysisReviewSteps` 个工具步骤（默认 12）检查可区分的新来源内容、对照、验收状态和进展停滞情况。改写检查点或重复相同请求并得到相同结果不算进展。有作业运行或正在恢复时暂停计数但不清零。优先级更高的来源告警可以延后停滞提示；只有实际投递的提示才会去重。无清单任务保存检查点时，缺少来源、仅有清单类证据或多处摘录来自同一次调用，每种情况在同一用户请求中最多提醒一次。有可用的证据链接就无需重复摘录。命令末尾的 `head` 等筛选操作仍可能限制检查范围。

<a id="research-notebook"></a>

**研究笔记**随常规模型请求写入会话日志。续接任务或压缩上下文后，协调者收到一份可独立阅读的笔记。优先级为 `continue` 且保存了下一项检查时，协调者先执行该检查，再扩大搜索范围；若新证据已使检查失效则跳过。超出上下文上限后的重试也走这条恢复路径。普通检查点已有保存回执，仅保存检查点或记录失败尝试时不重复发送笔记。

在 `resources/experience/` 中为每条经验维护一个 JSON 文件，文件名去掉扩展名就是 `experience` 的值。插件启动时校验随包发布的文件及 `modelResultBytes` 大小限制。修改后重启插件即可生效。任何触发条件生效前，`when.modules` 要求任务已选择其中列出的每个模块，`security_help` 读取也使用相同范围。`when.signals` 匹配覆盖范围限制，`when.operations` 匹配回执中操作名的最后一段，`when.miningActions` 匹配成功的 `security_mining_process` 动作种类，`when.linePrefixes` 匹配行首，`when.lineContains` 不区分大小写地匹配文字，`when.lineIdentifiers` 匹配代码式行中的完整标识符，`when.lineIdentifierSuffixes` 匹配成功读取的文本或命令输出中单行内的标识符后缀。原生读取的 `truncatedLines` 确有条目时发出不完整信号；完整的主动分页不会触发。通过模块范围检查后，满足任一触发条件即可提示，覆盖范围限制优先。每批工具结果最多展示一条 `summary`，同一用户请求内每条经验或同一 `deliveryGroup` 只展示一次。模型可按需查阅 `conditions`、`actions` 和 `pitfalls`。提示不会自动调用其他模型，也不能证明实际运行情况。

```mermaid
flowchart TB
  Scope["Check sources and priority"] --> Mode{"Trigger?"}
  Mode -->|Continuation or compaction| Full["Restore the current notebook"]
  Mode -->|Review or wrap-up| Changed{"New assessment?"}
  Changed -->|Yes| Delta["Show the first assessment or changed sections"]
  Changed -->|No| Skip["Skip notebook update"]
  Full --> Request["Logged model request"]
  Delta --> Request
```

[进度计算](src/investigation-progress.ts)从项目日志读取检查项和来源。[复盘调度](src/analysis-review.ts)决定何时提醒协调者。[笔记生成](src/research-notebook.ts)保留上次展示的内容用于对比。切换项目或开始新一轮用户请求后，比较从头开始。

笔记列出目标、当前优先事项、待核实的判据、已完成的检查及来源、阻塞点和失败尝试。工作台先核对所有已保存结果的来源，再决定优先事项。每组最多展示四条，省略的结果仍可能需要复核。判断按状态或对照结果分组。用 `security_scope` 查阅省略的记录，用 `security_evidence` 回查原始证据。

用 `security_checkpoint` 保存反证时，在 `observations[].contradicts` 中填写原文在所述范围内直接反驳的判断，最多 160 个字符。工作台将该判断和引文作为独立对照随检查点一起保存。已有判断需要另用 `correction` 更正或用 `withdraw-judgment` 撤回。前台测量复核只在同一个显式 `=== group ===` 分组或相同 JSON `context` 内比较重复标签；显式上下文不同的行彼此分开，没有上下文的行仍需按提示核实可比性。笔记不会从旧记录的自由文本推断排除项。重查时应说明哪些证据、范围或前提发生了变化。

笔记和提交提醒共用同一份验收清单。已通过的分项只能在声明的 `coverage` 范围内引用 `scopedEvidenceIds` 中的局部证据。对其他结论，这些记录仍属局部证据。已保存的结果复用同一组来源时，用 `checkId` 指向笔记中可见的检查项。若该项被省略，结果会附上来源和覆盖范围。证据缺失、执行失败或检查点的判断已撤回时，提交前仍会提示复核。

证据或下一步有变化时，更新同一条记录。复盘和预算收尾时，新评估可触发首份笔记。之后只有优先事项、检查、判断、已保存结果、限制或复核状态发生变化时，才替换或清除有变化的部分。重新打开检查时，该检查及依赖检查的检查点所关联的判断一并过期，显式依赖这些判断的结论也随之过期。独立观察仍可使用。保存结果本身不代表已经核实。

普通续接会带回当前独立检查点的 `reason`。压缩后，笔记省略 `summary` 和 `reason`，保留已保存的方向、原文摘录、适用范围和待解问题。仍然有效的反证用 `contradictedClaim` 标明被否定的判断。数值提醒独立运行。仅在主机运行的会话投影从每条成功的工具结果中选取最多四个正数，保留原始写法、识别到的单位和结果序号。无单位整数必须在同一结果中同时出现十进制和十六进制写法，且数值达到 `analysisRecallMinUnitless`（默认 1000）。投影跳过继承的事件，切换项目时清空。`analysisRecallEntries` 控制记录上限（默认 64，设为零仅关闭数值提醒）。

如果后续结果中的数值与已压缩的读数单位相同，相对原值的偏差不超过 `analysisRecallTolerance`（默认 0.0001，设为零时要求完全相等），系统会提示两次读数和结果序号，每条保留的原始观察最多触发一次对照。数值相近不能证明二者相关。提示随常规请求或溢出重试发送，不会触发工具调用或确认结论。

编写解析器、解码器或插桩配置前，先发现相关已有能力与方法；自定义代码用于填补已明确的缺口，且须进行独立比对。从用户要求的交付物出发，明确可观测的验收条件。用能区分竞争解释的实验决定下一步，校准自制测量方法，并用满足判据的证据完成检查。后续轮次开始时，协调者会收到已有的调查方向、一个已获支持的检查及其证据引用，以及一个待检查事项 ID（若存在）。先前分析者的解释仍需用引用的观测核验。

<a id="recorded-citations"></a>

`finding`、`revise-finding` 和 `complete-task` 接受 `citations`，也兼容已有 `evidenceIds`。源码引用提供 `kind: "source"`、`path`、`startLine` 和 `endLine`；可选 `sessionId` 选择授权 Session，可选 `callId` 选择较早的读取。Host 匹配最后一次成功且单次完整覆盖范围的 `read`，只保存记录中的所选片段，不重新读文件、不拼接不同读取版本。缺失范围和截断行会被拒绝；缺少截断元数据的旧读取明确保留不完整标记。协调者可引用同任务、同工作区的授权子 Session；子代理只能引用自身观察。`kind: "tool"` 引用为原生读取、搜索、Shell／任务输出或已接纳的 Playwright 观察提供 `callId` 和可选 `sessionId`，保留已提交工具输出及失败或限制，不将其认定为运行验证。显式捕获仍可用于高级证据管理。

报告引用使用带编号的 Markdown 脚注，包含证据 ID、提供者操作、会话及调用 ID、工件 SHA-256 和已保存的失败信息。源码片段保留记录的行范围。分次读取的页面应分别引用，或重新单次读取完整范围；拒绝信息会指出该范围。原生工具引用应选择支持各项结果的具体调用。补充发现文件包含独立的引用定义。Web 渲染器显示脚注编号与内容，不提供页内跳转；导出的 Markdown 遵循阅读器的脚注支持。

失败或取消的观测及已批准执行先保存可用字节和失败诊断，再拒绝调用。重复相同操作会报告已保存的失败，不再次调用 provider。没有失败的不完整观测仍可读取；存在证据记录本身不代表成功。

`security_capture_analysis(assetId)` 列出调用者自身 Session 中可采集的调用 ID，不保存证据；可选的 `jobId` 筛选已收集的后台输出，`offset` 按返回的 `nextOffset` 继续查询。列表不含命令或输出正文。后台任务 ID 不是调用 ID。将返回的 ID 传入 `security_capture_analysis(assetId, callIds)`，即可将调用者自身 Session 中已提交的原生 `bash`、`pwsh` 和 `job_output` 事件保存为不可变的脚本分析日志。后台采集包含已记录的 Shell 启动及截至所选调用的已收集输出。重复选择返回同一证据，并将它关联到每条匹配的调用记录。采集这些调用无需导入生成的脚本。失败、裁剪、外溢或未完成状态保持明确；不会读取外溢路径。资产关联由分析者声明，日志属于辅助证据：可供发现、子报告、检索和独立复核引用，但不能单独满足完整实现证据或已批准运行时验证的要求。

协调者、侦察、逆向分析和 Web 分析角色使用原生工作区工具及继承的 DSH 权限运行脚本。`security_capabilities.analysisDirectory` 返回 Session 工作区下 `.dsh/analysis/<task-session-key>/` 的绝对路径；缺少工作区或活动绑定时返回 null。查询不会创建目录或授予权限。协调者和子任务指令要求把生成脚本放入 `scripts/`、结果及日志放入 `outputs/`、中间文件放入 `tmp/`；Shell 调用以分析目录作为 `workdir`，用绝对路径读取原始输入。任务与 Session 标识决定各自独立且稳定的目录。文件跨轮保留；清理前需保存相关工具结果作为证据。用户要求的项目代码和交付物遵循项目布局。研究和复核角色不能执行脚本。项目停止和归档会取消跟踪的原生前台进程及所属后台任务，并等待清理。原生 Shell 取消涵盖 DSH 管理的进程树；外部服务或脱离的容器工作负载需要通过对应环境的生命周期操作清理。专用验证 provider 仍要求已批准计划。

只读 `toolboxDirectory` Remote 立即显示未检测的定义，打开页面不运行探测。`toolboxInventory` 和 `security_environment` 按当前目录检测所选工具 ID 及其递归依赖。Host 与 CLI 共享定义校验、候选路径发现、依赖排序、探测参数和结果解析。reverse 集合包含通过选定 Python 探测的 capstone 和 pefile 模块。CLI `doctor` 报告 Python 解释器、虚拟环境和 pip 信息；`import`、`export`、`--tag` 与 `--collection` 管理可复用工具包。`security_capabilities` 按查询词、标签、集合或工具 ID 返回有界摘要；`details` 加载所选工具或 `providerId` 的完整说明。`toolDiscoveryPageSize` 限制每页数量，`modelResultBytes` 限制完整响应。完整 `security_environment` 清单超出 `modelResultBytes` 时降级为精简的环境与工具标识摘要；用 `toolId` 或 `toolIds` 收窄查询可返回每个工具的完整条目和启动配置。其 `runtimeAction` 会区分空闲的受管容器、需要所有者启动的外部容器和由 `detail` 说明的不可用传输；获批的 mining 或 adapter 执行会自动启动空闲的受管容器，清单检测本身从不启动容器。固定系统指令保留发现规则，不枚举外部工具。每次发现调用都读取当前目录；导入的工具包无需重启或扩充固定提示词即可发现。适配器名称、操作与支持环境来自共享适配器定义，所选指南按需加载。TShark 详情区分可执行文件、驱动、接口与访问检查，并包含 Wireshark extcap 发现方法；版本检测不能证明抓包权限。

共享指导优先采用原生机器可读结果，并按当前安全问题选择有界查询。按需加载的[工具指南](src/builtin-tools.ts)说明二进制、抓包、动态、Android、HTTP 和扫描工具的格式及限制；[调查方法](src/methods.ts)衔接所需观察、最小查询、结果解释和停止决策。输入身份、参数和覆盖范围匹配时复用已保存结果。radare2 指引将相关查询合并到同一进程，执行一次所需分析；插件发现保留无目标调用参数 -q -c Lcj --，避免使用会禁用插件的 -NN。小型任务脚本筛选或关联字段，同时保留原始文件和定位信息。把文本放入 `stdout` 不等于结构化其内容。空结果、部分结果、截断、格式不支持或执行失败均需明确保留缺口；工具观察和建模假设应与 finding 及 review 结论区分。

Metasploit 详情包含 JSON 任务文件模板，区分可复用的模块设置、本次环境与目标绑定，以及实测运行结果。指南要求 agent 在 `scripts/` 保留 rc 模板，在 `outputs/` 保留实际执行的 rc 和带哈希的输出，并将调用捕获为证据。复用采用所选环境的实测启动参数，明确宿主与容器路径，通过相同 Docker context 复制文件。模块覆盖值保留适用条件，未执行的负对照保持未验证。获准的 `import-source` 可归档 `importRoots` 内的文件；checkpoint 引用文件和证据。这些是现有原生 Shell 工具的使用指引，不是自动配方执行器，也不代表 Metasploit 集成已验收。

经过身份验证的 toolPreferences Remote 在保存活跃会话选择前检查适配器、执行路由和已安装依赖。检查失败保留原选择；没有可检查适配器的工具会被拒绝。下一次模型请求通过 runtime-context 快照记录优先适配器路由：目录 toolId、可调用 toolName、environmentId、支持的操作和所需 moduleIds。无效路由明确显示不可用。模型在受支持操作中优先使用它们；辅助 Shell 工作仍受角色、模块、任务、沙箱和审批规则约束。使用其他方法前必须报告失败或覆盖范围缺口，不得静默更换所选可执行文件或环境。检查不授予执行权限，也不证明样本或设备已就绪。已保存偏好在 Host 重启后恢复，并传给委派子会话；恢复自动选择会清除偏好。

provider 原始输出先保存，再提交证据引用。证据记录保留样本、工具版本、参数、来源 Session/call、完整性和批准计划。`security_evidence` 按字节分页，或按行号选取已保存的源码读取结果；分页读取原始字节。每次检索都在内存中从可见项目记录和原始证据构建 SQLite FTS 索引，支持中文分词和标识符匹配。共享经验必须经过用户审核，始终是参考材料，不是本项目证据。

复盘和经验通过 `remember` 命令保存 `category`、`title`、`summary`、`conditions`、`actions`、`pitfalls` 和 `tags`。条目描述目标弱点、适用条件，以及能帮助下次识别、验证或防护的做法。工具报错和格式修正不属于可复用的安全经验。旧版自由文本可由整理任务读取，完成整理后才在界面中显示。

Host 运行期间，配置成对的 `knowledgeProvider` 和 `knowledgeModel` 后，知识整理按 `knowledgeIntervalMs` 定期执行（默认 3,600,000 毫秒；设为零关闭自动整理）。工作台也支持手动整理；未配置专用模型时，手动整理沿用发起会话的模型。独立且禁用工具的 Agent Session 记录完整模型请求与响应。`knowledgeInputBytes` 默认为 131,072 字节，`knowledgeOutputTokens` 默认为 8,192 token；`maxOutputBytes` 限制完整响应大小，`delegationTimeoutMs` 限制运行时间。

整理跳过未变化的内容，只处理同一项目。每条输入须恰好归入保留、合并或排除，也可以全部排除。被排除的操作笔记退出报告、搜索、共享和日常知识视图，journal 仍保留历史。无效、超限、已取消或与并发编辑冲突的结果不能覆盖记录；已共享内容变化后须重新审核。失败可手动重试或等待下一周期，停止项目会取消活动整理。

日志以一个 storage-domain 记录追加一个完整命令。独立 SQLite 占用锁保证每个安全目录只有一个 Host。重启撤销批准，并将未结算执行标记为待核对，不会重放注入或进程创建。相同操作重试不会再次执行。`import-legacy` 将原型 JSON 归档保留为不可变的用户声明记录；必须另行导入实际样本才能获得实测身份，原归档不会提升为已验证证据。

-----

<a id="source-snapshots-and-offline-checks"></a>
### 源码快照与离线检查

委派接受可选 `checkId` 和 `inputEvidenceIds`。关联检查必须属于指定项目和资产，在准入和绑定子任务时保持待检查且依赖全部完成。输入观察必须属于该资产，并通过字节长度与摘要校验；失败或不完整观察仍可用于解释阻塞。重试须显式提供本次输入。子任务记录的初始消息包含检查标题、完成条件和依据引用；原始观察通过依据工具读取。调查方法要求交接包含已完成范围、未决问题和反证，子任务重复采集前先读取 inputEvidenceIds；各 Session 的可写目录保持独立。待启动或运行中的委派阻止重开对应检查及受影响的上游检查，须先取消并等待清理。采纳报告不会完成检查或确认发现。

共享的[覆盖投影](src/workbench/coverage.ts)区分检查执行、观察和已采纳的当前复核。观察仅通过检查、依据和计划的显式引用关联。活动流 snapshot/project 帧可携带同修订的覆盖，不持久化派生结果。新报告使用同一投影，已保存报告保留原快照。未关联检查、采集不完整、模拟和未记录方式保持可见；数量不表示目标安全程度。

经过认证的 Connection Fetch 提供操作者专用 `GET/HEAD /api/security.report.export?projectId=…&reportId=…`。ZIP 包含选定报告、可选发现附录、不可变 JSON 快照、全部原始观察及其引用的计划脚本，按 SHA-256 去重。版本 1 的 `manifest.json` 映射记录与文件，并列出未包含的导入材料；`SHA256SUMS` 覆盖载荷和清单。导入样本和源码目录成员默认不包含，除非其字节作为观察或脚本被明确纳入。`exportMaxBytes` 默认 268,435,456 字节，限制去重后的未压缩载荷、清单和校验文件。缺失、损坏或超限内容会失败，不生成完整 ZIP。取消下载、卸载插件或永久删除项目时会取消读取并等待释放；生成另一份报告不会改变选定快照。

`import-source` 将选定的源码文件或目录保存为一个资产，包含相对路径、SHA-256 哈希和不可变内容制品。选择单个文件时，清单仅包含以该文件名命名的一项，不会导入相邻文件。目录遍历会记录排除的链接而不跟随它们，跳过 `.git`，并把超过 `maxSourceFileBytes` 的文件记为排除而不复制。源码树有独立的预算：`maxSourceEntries` 限制遍历条目（默认 100000，真实项目目录可以导入），`maxSourceBytes` 限制源码总字节数（默认 1 GiB）；`maxDerivedAssets` 不再限制源码树，继续限制 APK 成员和派生文件，`maxArtifactBytes` 继续限制单个制品。显式选定的单个文件不会被 `maxSourceFileBytes` 排除。`source` provider 提供有界的 `list`、`read` 和字面文本 `search` 操作；结果保留文件哈希、行号和续读位置。旧文件资产仍可读取。

`./native` 插件直接在 Host（包括 Windows）执行已审批的 `native/python` 计划。选择验证检查项和本机环境，提交完整 Python 脚本，参数为 `{}` 或环境工作区内的 `{cwd: 绝对目录}`。准备阶段发现已配置或可用的 Python，固定程序路径、版本、操作系统和已存在的工作目录。执行前重新核对这些值，通过标准输入和 `-I -u -B` 运行已保存脚本，不另行加载可变脚本包装器。输入和依赖仍为本机当前文件，应使用绝对路径并在结果中记录其身份。本机执行具有 Host 当前用户的文件、网络和设备权限，不提供 Docker 隔离；计划须说明影响和清理方式。审批、时长与输出上限、项目停止和子进程清理仍生效。脚本生成的文件保留；`graceMs` 配置进程清理宽限期。Windows DLL 需要 Windows 和兼容的 Python 架构。应新建本机计划，不能复用离线审批。

`./mining` 插件针对已登记的源码工作区执行盲态漏洞再发现。实验性的 `mining` 模块提供[漏洞挖掘 playbook](resources/skills/cve-mining.md)，门控 provider、`security_plan_mining` 与 `security_mining_process`；仅选择该模块时会禁用外部 Web 检索。任务入口会在不启动 Docker 的情况下解析环境、源码和可选修复参考的真实路径，并记录可构建全部源码变体、只能构建主要源码或完全不能构建三种验证模式。纯静态布局或修复版目录位于环境外时必须由操作者明确确认。系统不会隐式扩大环境目录；最小公共目录只作为显式配置建议。

`template` 动作创建四个阶段 check。`security_mining_process` 登记分析器、排位队列与源码变体子 check，并记录其终态。所有挖掘过程动作统一使用 `checkId`：登记动作选择父阶段，记录动作选择待更新的子 check；模型需要准确 schema 时可用 `security_help` 查询两类动作。主机会把这份持久状态投影到 `analysisDirectory/process/environment.md`、`queue.md`、`triage.md` 与 `validation.md`，这些 Markdown 不是可手工编辑的事实来源。完成任务必须满足四阶段及其子记录：每个分析器都有证据或准确不可用原因，C/C++ 队列包含独立的公共 API 索引/计数边界项，每个队列项记录代码及调用者、分析器证据、搜索范围、结论和终态，每个必需源码变体都有成功构建证据。长回合定期批次、后续回合与压缩恢复都会提醒模型先更新这些状态。

provider 注册受计划约束的 `build` 与 `run`。`security_plan_mining` 从所指 check 的资产推导 `sourceDir`，把每个 `buildTag` 放在隔离的可写目录，并只在字面量 argv 中替换 `{sourceDir}` 与 `{buildRoot}`。Cppcheck 必须先登记为分析器，在计划中作为唯一一步，使用 `--xml --xml-version=2`，不使用 `--error-exitcode`，以 `-iPATH` 排除路径而非使用不受支持的 `--exclude`，并在同一回合记录证据。识别到预处理或配置错误后，分析器 check 会保持打开；单独的配置准备计划生成工程配置或 `compile_commands.json` 后，再用新的独立分析器计划重跑。配置准备计划不会消耗新的分析器尝试次数。`security_execute` 只接收计划 ID，在询问审批前检查依赖、范围、模块、资产、尝试预算与一次性状态，再由主机提供执行身份和 revision。受管 stopped 容器表示空闲，会在批准后自动启动；外部 stopped 容器仍需所有者启动。`run` 将 sanitizer 崩溃与非零退出保留为观察，超时和取消才判为失败。`pnpm security:toolbox bootstrap-mining` 构建[工具箱镜像](resources/toolbox/Dockerfile)；[inspect-mining.py](resources/toolbox/inspect-mining.py) 只有在 ASan、符号化、`diffcheck.py` 与真实 Cppcheck `uninitvar` 探针全部通过后，才记录 `cppcheck.analysis: passed` 并更新配置。[security-cve-bench](../../../scripts/security-cve-bench.ts) 用于准备和评分固定版本的盲测案例。

`./offline` 插件仅通过已审批的不可变计划接收 Python 或浏览器脚本。配置本地 `docker` 和包含 Python、Node、Playwright、Chromium 的现有镜像；[镜像配方](resources/offline/Dockerfile) 与[浏览器运行器](resources/offline/browser.mjs) 定义运行时布局。准备阶段固定已安装镜像 ID，provider 不拉取镜像。计划提交完整脚本代码，不是宿主脚本路径；导入源码位于 /input/source（DSH_SOURCE_ROOT），临时文件放入 /tmp。给宿主路径加上 /tmp 前缀不会挂载该路径。可配置限制为 `image`、`memoryMb`、`cpus`、`pids`、`temporaryMb` 和 `graceMs`。这种 Linux 模拟不能读取 Host 磁盘路径或原生加载 Windows DLL；此类检查应选择 `native/python`。

每次执行使用新的非特权容器，禁用网络和设备访问，根目录与源码挂载只读，临时存储有界。浏览器请求从快照拦截到 `http://localhost`。脚本注入模拟硬件，打印运行时版本、事件与断言，并在断言失败时返回失败。证据区分模拟、静态和设备观察，保留失败及清理详情。容器测试覆盖 Python 和 Chromium，但不能证明固件或无线行为；Host 崩溃后仍需操作者核对残留离线容器。

模型的项目视图与搜索结果返回短摘要，包含源码证据的文件路径与读取范围；`security_scope` 按字节分页读取绑定项目修订的记录详情，`security_evidence` 可按字节分页读取原始观察，也可按行号选取已保存的源码读取结果。`modelResultBytes` 默认将完整模型工具响应限制为 16,384 字节，`maxOutputBytes` 仍用于采集。命令返回有界回执，完全相同的观察重试返回已保存证据 ID。子任务摘要保留在 Session 绑定中，不作为原始证据或报告正文。

`./packet-capture` 为本机环境中已导入的 PCAP/PCAPNG 文件资产注册固定的 `summary` 和 `packets` 观察操作。`parameters.protocol` 选择 `wifi` 或 `ble`；可选 `filter` 是 TShark 显示过滤器。需要 Python 和直接执行的 TShark 程序。Provider 配置 `maxPackets`（10,000）、`maxDecodeBytes`（16,777,216）及 `graceMs`（3,000）与工作台的时间、输出限制共同生效。证据保留抓包哈希、脚本身份、参数、工具版本和帧号、时间戳；失败及省略输出明确标记为不完整。HCI、空口抓包和 IP 流量分别标注，不推测缺失或加密字段。原始抓包只返回二进制元数据，不做 UTF-8 预览。采集角色可执行固定操作，研究者和复核者仅可读取已保存证据。

`deviceDirectory` 只读取进程内诊断缓存，不触发检测。显式调用 `deviceInventory` 或 `security_environment` 的 `devices: true` 检查 Windows 本机 Python/TShark 安装、Npcap 驱动、抓包及 nRF extcap 接口和 COM/PnP 身份。接口检查失败保留上次观测及其时间。通用串口不自动识别为 Tufty，不打开串口，真机采集能力保持未验证；发现过程不安装工具、不修改驱动。非 Windows 或非本机环境不支持设备检查。

`external-web` provider 接受操作者登记的 HTTP(S) origin、路径前缀、明确的 IP/CIDR 范围和本机或 Docker 环境。在已有任务中选择已配置的 Kali/Docker 环境会将该环境加入任务范围。准备阶段核验并记录容器内的 Python 传输，执行时从该容器发送已批准请求；凭据、Cookie、提取与脱敏仍保留在 Host 内存。每次审批仅允许一次执行；重试同一执行 ID 不会重发请求。重复验证需要新草稿和新审批。每次连接核验并固定执行环境内解析的地址，验证 TLS，拒绝代理路由、自动跳转和自动请求重试。

Cookie、Bearer、Basic 和表单/JSON 登录身份保存在 Host credentials 服务中。模板使用具名秘密引用和提取变量。登录支持隐藏表单字段、JSON Pointer 和响应头提取，最后一步必须有成功断言。提取缺失或歧义、凭据变化、断言失败、超时和取消都会停止后续步骤。每个身份使用独立临时 Cookie jar。登录正文被省略；保存响应前移除已捕获的秘密、Cookie 和提取值。永久删除项目会删除其身份。静态存储保护由 credentials 后端决定；此能力不提供独立加密保险库。

一份版本化 HTTP artifact 按稳定步骤 ID 保存观察和未执行原因。`security_scope` 读取 HTTP 历史和安全身份描述；`security_evidence` 通过共享、校验摘要的 Host reader 分页读取请求、响应头或正文。HTTP 发现引用区分基线、验证和补充观察；修改关联需要重新独立复核。打开历史、恢复项目或重启 Host 均不会重放 HTTP 请求。

<a id="understand-the-implementation"></a>
## 实现

<details>
<summary>实现细节</summary>

任务与会话归档由 `workspace-archive.ts` 协调。任务状态先于原生会话状态保存，同步未完成时保留操作身份以便重试。[兼容清单](../../../scripts/security-compatibility.json) 记录共享源码补丁、消费者、行为检查与撤除条件。在仓库根目录运行 `pnpm run check:security-compatibility --inventory-only`，检查固定上游祖先、精确共享源码归属和必读 Session 事件，包含工作区改动及上游已有包中的新增文件。完整命令还会构建并运行消费者、录制会话和浏览器检查。

角色工具筛选处理继承的工具，包括全局工具和预设工具。`advisor` 等会话专属工具保留在所属作用域中；执行守卫对每次工具调用检查角色能力集，包括这些会话专属工具。

仅限 Host 的 `securityWorkbench.getAnalysisPhase(agent)` 根据已累计的用量和保存成功状态同步读取当前阶段，返回 `exploring`、`closing` 或 `finalizing`。`getStalledReviewCount(agent)` 从首次复查建立基准后，统计待验收项或未完成检查点连续多少次定期复查没有进展。新证据或新增比较会重置计数。仅改写笔记、存在后台工作或恢复上下文本身不会重置计数。首次保存检查点前，空闲复查遇到连续失败时可提示一次复核证据，不增加停滞计数。两项状态都只保存在当前进程中，重载插件或释放 Agent 时清空。

Host 集成通过 `securityWorkbench.saveAnalysisCheckpoint` 保存进展，并传入所属的已记录工具调用 ID 和调用者信号。它执行协调者命令校验并返回已提交回执；既不授予操作者权限，也不宣告任务完成。

<a id="provider-design"></a>
### Provider 设计

适配器接收任务请求，在采集前解析部署选择。[操作目录](src/tool-adapter-catalog.ts)声明实际 provider、语义参数、依赖、支持环境及角色准入。工具注册、发现、调用归属和工具卡片使用同一份声明。可执行文件已安装，不代表服务、设备或目标可以访问。

```mermaid
flowchart LR
  M[Model: asset ID and operation] --> A[Semantic adapter]
  C[Operator installations and bindings] --> A
  T[Task environments] --> A
  A --> R[Controller: scope and execution lease]
  R --> P[AnalysisProvider.resolve / run]
  P --> B[Configured subprocess or service]
  B --> E[Immutable evidence and diagnostics]
  E --> O[Bounded receipt and retained pages]
  Q[Plan request] --> V[AnalysisProvider.prepare]
  V --> N[Pending plan]
  N --> X[security_execute]
  X --> G{danger-full-access or self-approve}
  G -->|granted| A2[Approved plan]
  G -->|ask| H[Operator approval inside the call]
  H -->|allowed| A2
  H -->|declined| D[Revoked plan]
  A2 --> R
```

操作者已将会话置于 `danger-full-access` 时，待定计划无需再次询问直接执行；配置了 `approval.sessionSelfApprove` 的部署同样如此。这两条路径都不记录“有人应答”：保存的决策以 `by: session` 标注既有授权并写明来源，而每次真实应答记录 `by: operator`；计划审批界面会显示批准来源。会话的审批策略为 `never` 时无法应答任何提示，计划保持待定并明确说明阻塞原因，而不是被记录为拒绝。

与原生 Grep 一样，模型提供问题和查询范围，实现选择后端并组织参数。例如，`security_ghidra_headless` 接收 `assetId`、`operation: functions` 和 `limit`；其 provider 使用所选 Java 可执行文件和 Ghidra 发行版分析导入的样本。`security_adb` 接收包查询，由环境选择设备。`security_packet_capture` 接收已导入抓包及 Wi-Fi/BLE 参数，由配置选择 Python 和 TShark。服务凭据、可执行文件路径、启动前缀和容器设置不是模型参数。

适配器负责发现与配置解析。Provider 负责参数校验、分析语义和证据内容。环境 provider 负责执行位置及既有生命周期规则；控制器负责项目范围、角色、租约和审批。只读适配器使用 `observe`。数据库修改、插桩及其他计划操作继续经过既有计划准备、审批和 `security_execute`；只读工具不接受这些操作。已批准计划保留解析后的身份，执行时不重新选择默认值。

安装按环境配置一次。固定绑定优先，单次请求与绑定冲突时会被拒绝。两者均未指定时，`file`、`strings`、`readelf`、`nm` 和 `apk` 按任务顺序选择第一个平台兼容、已配置全部依赖的授权环境。其他适配器仅在任务中只有一个兼容环境时继承该环境。执行失败不会自动换环境重试。修改绑定不编辑安装、不探测软件、不启动容器。Ghidra headless 要求所选 Java 可执行文件与发行版；ADB 要求环境设备 ID；离线抓包分析同时依赖 Python 和 TShark。依赖分别检测，缺少可选插件不会禁用其运行时的其他操作。

目录导入保留源树快照，并自动将其中二进制成员注册为文件资产，保留父资产身份。旧任务可调用 `security_command` 的 `import-member` 操作，指定源树资产 ID 和精确清单路径。这直接读取校验后的已保存字节，无需复制文件或扩大 `importRoots`；被排除成员和其他项目仍不可访问。返回的文件资产可用于 binary 和专用 provider。源代码文本继续支持按行读取和搜索。模型不得重复重试配置未变的失败，也不能将身份检测成功视为分析完成。

目录分析先调用 `source.directory` 并设置 `path: ""`：每页返回直接子项、后代文件数量和字节数。文件行保留哈希、文本标记和扩展名提示；这些提示不验证实际格式。该操作只读取清单，不打开成员内容。进入相关子目录，为 `source.read` 或二进制／专业工具分析选择具体文件，并用 `directory` 或精确 `path` 限定 `source.search`（两者互斥）。不提供选择条件的搜索保留全快照行为。`source.list` 保留扁平清单分页。建立快照仍需读取导入字节；浏览目录不代表已经分析其中的文件。存储的文件清单不包含空目录。

| 环境 | 语义接口 | 准备与诊断 |
|---|---|---|
| 本机 | 静态适配器、Ghidra headless、ADB 查询、Wi-Fi/BLE 离线分析 | 配置 CLI 安装，按需配置 Android 设备。 |
| 托管 Docker | 静态适配器 | 容器可执行文件属于配置镜像；Host Docker 启动程序单独配置。 |
| 外部 Kali | 原生工具与脚本流程 | 保留 Docker context、容器名、工作目录、网络和安装；检测成功不会自动开放语义执行。 |
| Android | 通过选定 Host 环境执行 ADB 设备与包查询 | 配置 `deviceId` 和 ADB；调用时检查设备连接。 |

失败区分配置、依赖、目标和执行阶段。采集保留可用原始输出与不完整状态；证据读取和幂等恢复不重复分析。ADB 保留原始文本；抓包分析保留 JSON，包括 Ghidra headless 在内的静态适配器保留结构化观察与明确的失败信息。版本探测不增加分析调用次数。服务或设备访问未经观测时保持未检测状态；安装检测通过不授予权限。

集中配置减少重复拼装命令及误选设备或容器。复用 provider 执行让模型工具和操作员 API 保持相同的取消、租约及证据归属。固定接口仍仅覆盖声明操作，并依赖真实软件和目标。高级脚本或不支持环境可先用指定 `toolIds`、`details`、`native: true` 的 `security_capabilities`，再用 `native: true` 的 `security_environment` 加载指引。Shell 继续遵循既有权限。适配失败不会静默转为 Shell 调用，迁移不会拉取、重建、替换或停止外部容器。取消外部客户端不能证明远端已完成；不确定的完成状态保持未知。

[路线图](../../../docs/roadmaps/security-analysis.zh.md#provider-adaptation)分别记录交付和真实环境验收。Loader 测试使用模拟服务与子进程夹具，不能证明真实 Ghidra 安装、Android 设备或外部 Kali 执行已验证。

模型工具与生成的 Remote 方法共用[领域控制器](src/workbench/controller.ts)。[命令 schema](src/workbench/commands.ts)为浏览器提供类型，不引入 Host controller 及其 Session 服务声明。provider 注册返回 disposer，并通过现有 Loader 组合。服务增加指引和执行守卫，不修改 `agent-loop`。明确的 Session 绑定决定协调者、侦察者、逆向分析员、研究员和复核者权限。新的委派 Session 返回证据 ID 和不确定性；普通 job 结果保留其 Session 链接。

[领域日志](src/workbench/journal.ts) 保存检查及尝试的权威状态，jobs、goal、todo 负责运行中的协调。制品存储按哈希发布完整内容。不发布 invariant companion：日志投影只有一个写入者，并在重开时校验；provider 在执行入口核对当前身份及权限。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [安全分析路线图](../../../docs/roadmaps/security-analysis.zh.md)
- [实验性插件](../README.zh.md)
- [架构](../../../docs/architecture.zh.md)

-----

## Web 靶场支持

./web 和 ./laboratory 插件提供批准后的 HTTP 证据采集与操作者显式管理的靶场生命周期。配置见 [Web 靶场指南](../../../docs/user/guide/security-analysis.zh.md#local-web-laboratory)，未验收或延后项见 [交付范围](../../../docs/roadmaps/security-analysis.zh.md#web-delivery-scope-2026-09-22)。版本化配方使用官方 Kali，记录已安装软件包，并以已知 yescrypt 向量检测作为构建条件。操作者可从本地 Docker 镜像库复用 `existingImage`（默认 `vxcontrol/kali-linux:latest`），不拉取或构建工具箱。复用会固定镜像 ID，在自有断网容器内检测工具，记录 yescrypt 失败而不阻塞 HTTP；缺少 Python 运行时则拒绝登记。每次复用或构建产生独立版本，升级时保留已有靶场。安装 Nuclei 和 Metasploit 不会增加专用 provider 接口；原生 Shell 调用遵循 DSH 权限。

独立复核绑定发现内容、同目标证据和复核子 Session。完整的静态实现材料可支持独立复核后的确认或反驳；身份、版本及字符串线索不能单独确认。运行验证结论仍须具备已完成的批准计划。当前分析代理撰写报告提交，Host 校验和排版，不再请求模型。主报告结论先行：开头是已保存的 `verdict`（旧提交回退为 `summary`）和一张当前未排除发现的表格（影响、触发条件、状态），或带 `noFindingReason` 覆盖说明的明确“未发现”声明。随后是针对正式发现的修复建议，再是支撑性的结果、验证过程、方法和限制；范围、任务目标和[固定引用片段](#recorded-citations)置于附录。修复建议同时单独导出为 `recommendations.md`；超出的发现进入可选附表，JSON 保留项目记录。`reportMaxFindings` 默认五条。发布失败或超限时保留已保存提交以供重试。

用 `security_checkpoint` 保存方向标题（最多 100 字符）、阶段、转向原因、结论、下一步（后三项各最多 300 字符）及证据或发现引用。Host 提供修订号和操作标识。保持相同标题与阶段会更新当前方向，任一改变会新建方向。既有 `security_command` 的 `checkpoint` 动作仍可用。检查点、`requirements`、`progress` 和 `finish` 都会拒绝观察修订号之后所属项目或当前 Session 的项目选择发生变化的保存。其他项目的提交不会引发冲突。

活动记录按方向对每次观察到的 Provider 或 Shell 调用计数一次，不改变审批修订号。安装检测不计入分析次数。对于工具身份未确认的请求，`followActivity` 将 `tool` 留空，按 `shell` 和可选的 `requestedProgram` 分组。记录开头直接指定 Node.js、Python 或 WSL 时，可识别请求的程序，也支持前置简单的 PowerShell 环境变量赋值。`activityDetails` 显示相同的程序名，另列候选工具。两者都不能证明程序实际运行。

请求错误、确认截断、正常退出但写入标准错误的调用分别统计。失败、取消、重启后的未知结果及不完整输出与安全结论分别显示。主动转入后台和超时转入后台的任务都受项目取消控制，直至结束。超时转入后台的调用须有对应的任务注册记录才能关联后续输出。每个方向保留最近一次完成的协调者回合简报，简报有长度上限，启用探索预算时会标明本次请求累计用量、探索上限和缓存计入方式。`activityPageSize` 默认为 20，每页可配置 1–100 条详情。

分项进展自动包含方向摘要，无需再保存检查点。收尾时仍可基于已有结果记录分项进展、验收或处理委派。记录部分进展不会自动验收或认定整个任务完成。

检查点最多保存四条 `observations`。从当前 Session、当前项目的原生分析工具、`security_static` 或已注册分析适配器的可见结果中逐字引用。多条结果匹配时用 `callId` 指定来源。传入 `wholeLine: true` 可保存唯一匹配的整行（最多 240 字符）。检查范围与未知项由分析者填写。省略列表会保留当前方向的笔记，传入列表会整体替换，传入空列表会清空。若校验报错，按字段位置修正后重新提交整批。诊断区分原文缺失、来源不支持和匹配歧义。

续接、压缩恢复和预算收尾时，协调者会看到检查点之后本会话新发起的分析调用数，以及其中最后发起的一次调用的状态。核对后续结果再沿用旧摘要。同一引文优先展示当前解释。历史观察超过四条时，项目日志抽取最早两条和最近两条。此时笔记优先展示同一分项前一个方向的引文，每个历史方向最多一条，去重后合计最多四条。适用范围和待解问题反映保存时的情况。

用 `security_command` 的 `judge` 保存一项判断，填写 `title` 和可选的前提 ID 列表 `dependsOn`。可直接给出 `observations`、`evidenceIds`，或用 `checkpointId` 复制该版本的来源。未检验时省略 `comparison`。记录检验时填写判据 `criterion`、实测结果 `result` 和分析者的判读 `outcome`（`supports`、`contradicts`、`inconclusive`），并至少引用一项来源。它不会自动完成正式检查。已有计划的验收条件满足时，用 `finish` 关联证据。

用 `security_scope` 的 `judgment` 类型查阅完整记录。纠正时用 `judge` 指定 `replaces`、原因和新依据，撤回时用 `withdraw-judgment` 指定 `id` 和 `reason`。两者都会把直接和间接依赖旧版本的当前判断标为待复核。重新评估后显式替换，依赖不会自动转移。登记 `contradicts` 时，与其标题和检查点版本完全相同的旧判断及其依赖也会标为待复核。复盘保留有效反证。失效判断仍可查到状态、原因和已有的来源引用，笔记省略其结论正文。其他关系仍需显式登记。

要离线比对，在仓库根目录运行 `pnpm exec tsx scripts/audit-session-observations.ts --literal TEXT SESSION_FILE`。可重复使用 `--literal` 指定多个值，或在末尾追加本地会话文件。`--through-seq N` 将审计限制到指定事件序号（含）。输出逐个用户轮次列出字面值在工具结果、已提交检查点和最终可见回复中出现的位置，并报告已记录的探索预算通知。逐字匹配只说明相应文本出现过。


<a id="continuous-improvement"></a>

## 持续改进

改进分析从成功与失败的安全任务中发现本 Agent 在能力、流程、脚本和方法论上的不足，提出可复用工具、缺失接口、委派改进、脚本参数化、流程调整或可重复执行的调查方法，并附实际依据和验收场景。方法改进可落实为提示词、技能文档或工作流规则，无需新增工具。网络与 IoT 复盘重点检查协议状态、抓包/固件/日志关联、可复现验证，以及协作中的上下文缺口。目标漏洞仍归安全发现管理。允许没有建议。工作台提供手动分析、统一改进池、人工状态和可交接的编码任务；操作见[用户流程](../../../docs/user/guide/security-analysis.zh.md#continuous-improvement)。

服务的 `evolution.auto` 默认为 false，安全 profile 将其设为 true。新增活动后，`idleMs` 默认等待 300,000 毫秒；协调会话、子任务、检查和后台作业须全部空闲。手动请求也等待空闲，但不等待静默间隔。每个任务保留一个请求；`concurrency` 默认为一。新增活动取消分析并重新等待。停止、归档和卸载会取消并等待执行结束。待处理请求跨重启保留；中断运行重新排队，失败则等待新增活动或手动重试。历史任务不自动回溯。可见事件、项目记录、活动摘要和按相关性排序的归并候选轮流进入完整请求预算，并准确记录省略数量。过大条目会被跳过；指令或任意可用观察均无法装入时明确报错。命令文本相同不代表脚本或输入未变，活动摘要未含诊断也不代表原日志缺失。

专用 `evolution.provider` 与 `model` 必须一起配置；否则沿用最近观察到的协调者已解析 provider/model。独立分析沿用模型默认推理强度；`evolution.reasoningEffort` 可显式选择受支持的强度，不支持的值会在发送请求前报错。该设置不改变协调者。在推理与正文共用额度的服务商上，`outputTokens` 同时限制两者。默认 `inputBytes: 131072`、`excerptBytes: 2048`、`outputTokens: 65536`、`timeoutMs: 300000`、`maxCandidates: 20` 和 `maxSuggestions: 5`。输入包含有界可见记录、准确 Session 序号、任务记录、运行版本、截断标记和历史资料缺口。事件发生时确定归属；工具结果保留调用所属任务。不收集推理流。候选筛选匹配组件、适用条件和预期改动的中英文关键词；模型归并保留人工进度，准确来源去重。已验证建议收到新依据时提示复查，不改变状态。

独立 `security_evolution` 存储域串行提交包含运行、记录、建议和回执的原子状态记录，其修订号不改变安全审批修订号。操作者删除命令检查此修订号，并原子移除共享建议、实施回执和运行列表中的引用；已保存的运行输入与原始 Session 保留。正在执行的合并若引用已删除建议，会整体失败而不发布部分结果。永久删除任务接入现有可恢复清理，移除任务记录与快照，保留共享建议中其他任务的贡献。导出即时生成，仅附有界摘录，不附样本或完整会话。原始及复盘 Session 沿用现有保留规则；用途标记继续保留，禁止将复盘 Session 作为普通 Agent 续聊。

共享模型执行器使用独立持久 Session，记录完整请求与响应，并禁止工具执行。其 token 用量额外于原分析任务。它不修改源码，也不启动编码工具。回执导入保留编码 AI 的声明；只有明确的人工操作才能将建议标记为已验证。浏览器类型及 Remote 方法见[子系统参考](../../../docs/subsystems/security-workbench.zh.md)。

<a id="model-experience"></a>

普通回答与恢复出的值无需先生成正式报告。持久化失败不否定已独立验证的结果，应说明哪些内容未保存。需要保存任务报告时，协调者以 `security_complete` 或详细的 `complete-task` 命令收尾已实现的目标，提交 `verdict`、`summary`、可选 `methods` 和 `analysis`、含标题、准确成果值及引用的 `results`、`limitations`、可选的关联发现的 `recommendations`；面向漏洞的任务未记录发现时，提交 `noFindingReason` 说明已检查的范围。Host 保存校验后的提交和固定证据，报告状态为 `saved`。单独由用户触发的 `report` 动作才写入报告产物。普通回合结束、预算耗尽及等待均不表示任务完成。解题成果无需创建漏洞发现。`report` 发布已保存提交，不重新读取文件、匹配引用或请求模型；材料相同则复用已保存报告。发布期间发现或复核变化会拒绝发布，取消会停止发布，重启将未完成交付标为中断。失败时保留成果以供重试。旧提交缺少可选正文时根据已保存结果生成基础报告。当前提交已发布报告时，回执才提供该报告的鉴权下载链接 `/api/security.report`。仅在用户明确要求时另写 Markdown 文件。

## 模型体验

### 安全上下文

#### 模型看到的内容

协调者使用 `security_scope` 等领域工具分解检查、检索证据、准备计划并汇总结论。skill 目录提供方法摘要。任务与模块入口方法自动作为已记录的 `security-method` 指令提供；`skill` 加载其他方法。自动提供与 `skillUsage` 统计的用户显式加载及工具读取分开。子 agent 只看到分配的资产，返回摘要、证据引用、不确定性和建议。外部输出、共享经验与子报告是待核对数据，不能扩大权限。未汇总的调用达到 `analysisProgressCalls` 次（默认 12 次）时，继续采集或委派前须声明任务范围或更新清单。单目标任务在检查点中声明一次 `singleObjective` 为真，此后在证据或方向变化时保存进展。清单优先于已有的单目标声明，允许当前批次的直接调用完成。待办项用 `security_progress` 或 `finish` 更新。范围、权限和预算仍逐次检查。查询、整理已有证据、清理作业及提交已验证结果不受此限制。调用次数不会推进阶段。运行时上下文直接提供 analysisDirectory；原生工作区读取、计算和脚本不要求先查询目录。专用方法细节仍通过技能和能力详情按需获取。

#### Token 影响

skill 摘要占用目录上下文，入口正文在任务工作或新选专用模块开始前加入一次。跨步骤和轮次复用保留的正文，包括显式加载和成功工具加载；正文被压缩移除后才可重新加载。其他方法仅在加载时增加正文上下文。领域工具响应使用 `modelResultBytes`，原始采集使用 `maxOutputBytes`。`analysisTurnTokens` 默认允许每次用户发起的分析及其内部续行使用 120,000 个探索 token，计入未缓存输入、缓存写入和输出。`analysisTurnTokens: 0` 关闭这层额外探索限制，不改变 provider 或 agent 的限制。`analysisCountCacheReads: true` 还会计入重复的缓存读取；两种模式均保留完整的模型用量日志。实际累计用量达到限额时，模型会收到已记录的收尾指令，并沿用既有输出上限。计费不根据一次冷缓存读取预测下一次请求；一次探索请求可能超出剩余额度。这是探索阈值，不是总 token 上限；有界保存、清理和交付请求还会消耗输入与输出 token。方向复查和常规收尾期间保持工具定义不变，执行端拒绝当前阶段不允许的调用。这避免仅因预算权限变化使缓存输入失效，但不保证 provider 命中缓存。 `analysisWrapUpSteps` 默认允许最多三个含工具调用的步骤，供已有证据读取（`security_scope`、`security_evidence`、`security_help`）、`premise_check` 的已有证据检查、保存准备与保存、`security_checkpoint`、`security_complete` 及 `security_command` 的 `checkpoint`、`complete-task` 或 `report` 动作使用。读取、前提准备和失败的保存不算持久化成功；`premise_check save` 必须返回 `saved` 回执。收尾期间仍禁止前提提交与顾问咨询。保存成功或额度用尽后禁止继续保存与读取，并要求生成最终回复，说明未保存进展等限制。最终回复前仍可有界清理当前 Session 所属的已有作业：调用一次 `job_list`，每个作业尝试一次 `job_output`，每个运行中作业尝试一次 `job_kill`。这些尝试不占用保存步骤。如果最终交付阶段的一次请求未推进获准的清理，包括空 `job_list` 被拒绝，模型会获得一次已记录的纯文本交付请求。该请求移除工具定义并拒绝所有工具执行；再次发出无效调用会结束轮次，不再重试。这个例外请求可能使缓存前缀失效。获准的清理失败后仍可继续有界的剩余清理并给出最终回复。等待取消的作业仍属于未完成作业。仍有价值但无法在获准读取内完成的工作可通过 ID 和状态交接。委派任务仍可使用 `structured_output`。执行端检查命令动作；完成任务仍要求目标已实现。 最终回复后，普通内部通知不能重开探索，也不会为已收尾的分析再次调用模型。显式配置的 Helper 输出恢复提示可请求一次无工具交付回合，但不会重开探索。Host 复核插件可先调用 `securityWorkbench.prepareAnalysisDelivery(agent, message)`，再用该通知原样发起续行，预留一次纠正请求。许可绑定通知身份与当前用户请求；摘要相同不足以获得许可。纠正请求移除工具定义、拒绝所有工具且不允许继续重试。累计用量保持不变，新认领的用户输入会撤销未使用的许可。新轮次认领用户消息时，会在组装工具前重置额度。阶段总结说明已确认结果、保存的证据、缺口及下一步，不把调查标记为完成。

#### KV Cache effect

常规收尾保持工具定义不变。执行检查只放行剩余清理操作，进入纯文本交付后拦截所有调用。单独的恢复回合可以隐藏工具。skill 目录作为上下文记录，已加载的方法和项目状态通过已记录的工具结果进入上下文。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- Ghidra headless 要求所选发行版及兼容 JDK，不提供 GUI 控制、任意脚本或外部项目编辑。MIPS O32 修正覆盖已有的 float/double 签名；RISC-V 修正仅支持 RV32 ilp32。 RV32 修正需要包含浮点存储和参数规则的 ilp32d 原型。Ghidra 11.3.2 的默认 RV32 规范缺少这些规则。省略 `riscvAbi` 即可保留原有调用约定。
- 已在本任务创建的 Windows 进程上实际验证 Frida 17.18.0 观察与清理。目前没有 Android 设备；现有 Kali 镜像缺少 Frida、JADX 和 Ghidra，镜像存在不等于分析环境受支持。
- 真实 DeepSeek 教程分析已跑通静态证据和子 agent 报告回收，但出现错误的 ELF 解读。结构化格式解析尚未完成；新版简报仍需真实模型运行与 GUI GIF 验证。keyless 测试与外部响应模拟分别作为证据。
- 不可变源码和二进制读取可独立运行。Provider 标识共享外部实例并使用独占租约；Ghidra headless 租约覆盖其自有项目缓存。GUI 集成、丰富的组件/JNI 关联、远程实验室、语义搜索、设备专属 IoT 验证、fastboot 写入和 John 密码审计仍不可用。
- Android split APK 验证会被拒绝，因为单个导入的 base APK 不能证明完整安装包身份。本机 attach 会拒绝无法提供启动身份或可执行文件身份的平台。
- 整理处理项目的完整知识集合；超过 `knowledgeInputBytes` 时直接失败，不截断内容。自动任务需要 Host 持续运行且已配置模型。语义等价由模型判断，共享结果仍需用户审核。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作记录（非规范）</summary>

无。

</details>
