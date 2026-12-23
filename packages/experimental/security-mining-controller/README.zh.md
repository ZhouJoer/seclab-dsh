---
description: "将每个安全挖掘 v2 项目绑定到独立 Session，并提供带认证、可从重启恢复的 Remote 控制面。"
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining-controller

[English](README.md) | 中文

## 概述

为每个 mining-v2 项目创建独立 Session，保留可从重启恢复的绑定回执，并通过 `securityMining` Remote 命名空间提供生命周期操作。Controller 拥有 Session 身份和编排；[`@deepseek-ai/dsh-security-mining`](../security-mining/README.zh.md)拥有项目、发现项、运行和报告事实。

创建流程可以保留旧任务的后继来源身份，但不会授予旧 Workbench domain 的访问权限。

操作者可以显式接管早于独立 Session 机制的 v2 项目；启动过程不会自动接管它们。

## 目录

- [使用此包](#use-this-package)
- [了解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

在 mining 核心、Session controller、Workspace 注册表、Session projection 注册表、Typert 注册表、Remote 访问服务和已路由的 storage-domain facility 之后挂载 Controller。

```yaml
- name: '@deepseek-ai/dsh-security-mining'
  config:
    snapshotRoot: /var/lib/dsh/mining-snapshots
- name: '@deepseek-ai/dsh-security-mining-controller'
```

`securityMining.create` 根据调用方操作 ID 预留确定性的 Session ID，以 `security-mining` Agent preset 创建该 Session，使用派生的操作 ID 创建核心项目，提交绑定，写入 `plugin:security-mining/project-bound`，并将初始目标加入队列。请求可以指定一个 Workspace 或显式 Session 目录，但不能同时指定两者；使用 Workspace 的创建只有在 Session 已归入其中后才会成功。完全相同的重试返回同一个 Session 和项目，并会修复已创建 Session 所缺失的 Workspace 归属。启动时会协调这些步骤之间遗留的每条持久创建回执。普通 Session 创建不能复用已预留或已绑定的身份。

所选 Workspace 负责 Session 放置与导航，而不定义 Mining 源码身份。项目源码在获取阶段成为不可变快照，专用 preset 不会暴露通用 Workspace 文件工具。即使 Workspace 中存在无关文件，源码检查与证据路径仍通过项目快照解析。

创建请求可以包含可选的品牌化 `legacy-workbench-mining` 来源。该来源参与幂等校验并保存在持久绑定与 Session 投影中，但不会授予旧 Workbench domain 的访问权限。后继任务仍会获得新项目和 Session，并重新捕获源码快照。

在独立 Session 机制之前由早期 v2 core 创建的项目可通过只读 `securityMining.unbound` Remote 查询。启动过程不会重写或接管它们。操作者需使用稳定操作 ID、目标和 Session 目录调用 `securityMining.adopt`；controller 会要求项目已有锁定扩展计划，创建一个确定性的 Session 并保存绑定，而不替换项目事实。

Remote 命名空间提供 `preflight`、`create`、`adopt`、`project`、`projectById`、`list`、`unbound`、`followList`、`follow`、`run`、`cancel`、`resume`、`findings`、`signoff` 和 `report`。按 Session 选择的调用携带现有 `session` Remote 资源；按项目选择的读取携带独立 `mining-project` 资源。`followList` 发布实时项目列表，核心 mutation 提交后会同时发布列表和当前项目帧。`run` 只接受固定的采集、分析器、锁定扩展、动态验证、发现项、生命周期和机器审查操作。通过 Session 调用时，它不接受调用方提供的项目 ID。`signoff` 拒绝没有已认证 Remote peer 的进程内调用，并根据该 peer 身份派生持久 reviewer ID。

Controller 注册 `securityMiningProject` Session projection。其 fold 会验证绑定记录，对无关事件返回同一状态引用，并只向客户端公开项目 ID 和标题。完整绑定仅供拥有该数据的 Host 服务读取。初始目标使用类型化的 `security-mining-objective` 消息来源，因此重试可以识别已入队的提示而不会重复写入。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现内部细节——点击展开</summary>

[`src/journal.ts`](src/journal.ts)串行化创建与接管预留及绑定提交。[`src/domain.ts`](src/domain.ts)写入版本三持久记录，同时兼容读取版本一和版本二。[`src/projection.ts`](src/projection.ts)拥有插件记录、消息来源和纯 Session fold。[`src/index.ts`](src/index.ts)协调崩溃点、路由 Remote 调用，并将预期的 Controller 和 mining 错误转换为 `security-mining/failed`。

创建流程先写绑定表，再将操作标记为已绑定。若在两次写入之间崩溃，重试会接受相同绑定并完成回执，因此仍然安全。Session 和核心项目身份来自同一调用方操作，但使用不同命名空间的摘要。Controller 不保存可变项目状态的第二份副本。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [安全挖掘核心](../security-mining/README.zh.md)——固定生命周期、证据规则、持久运行和扩展槽。
- [Session projections](../../session/session-projection/README.zh.md)——同步 fold 和客户端 projection 交付。
- [Session controller](../../api/session-controller/README.zh.md)——Session 创建、Agent 激活和 Remote 资源。

-----

<a id="model-experience"></a>
## 模型体验

### 独立 mining Session

#### 模型看到什么

初始用户消息包含项目标题和操作员目标。独立 Agent 启动时，controller 会屏蔽继承工具并拒绝非预期的 preset 自有工具；只保留 `security_mining_*` 生命周期与不可变快照源码工具以及规划工具。通用 Workspace 读取、搜索、执行与写入工具均不可用，最终人工签核也不可用。工具结果及其参数保留在 Session 日志中，绑定记录保留来源选择和锁定扩展计划。

#### Token 影响

第一次请求包含一条目标消息和所选 preset 的 schema。项目读取和命令追加普通的有界工具结果；Controller 不会添加重复的 system prompt 段落。

#### KV Cache 影响

preset 和工具 schema 在各轮之间保持稳定。项目更新追加在缓存前缀之后，Session 绑定 projection 不改变模型输入。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **每个 Session 一个项目**——已绑定的 Session 不能重新分配，项目也不能获得第二个 Controller 绑定。
- **启动协调是异步的**——服务可用后，未完成的创建仍会继续协调；外部依赖不可用时，其原创建操作仍可安全重试。
- **Remote 授权由组合负责**——此包声明 `session` 和 `mining-project` 资源，但非 owner 策略决定哪些 principal 能获得任一资源。
- **Mutation 投递仅限当前进程**——Host 运行期间，核心 mutation 提交后会发布 follow 帧；客户端重连后重新加载持久状态，不会回放错过的帧。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
