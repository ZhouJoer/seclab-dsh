---
description: "创建可从重启恢复、生命周期变更受保护且范围固定为重大漏洞的源码安全审查项目。"
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining

[English](README.md) | 中文

## 概述

为本地源码目录或 Git URL 与 revision 创建持久化全量审查项目，以及经过证据准入的重大安全问题。每次变更都使用幂等键，项目状态转换还使用预期 revision。Host 重启会把活跃工作标记为已中断，直到调用方恢复它。主报告只包含由动态确认或完整静态证明支持、经独立机器运行接受并由已认证人工身份签核的问题。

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
```

该行等待 `ctx.storageDomain`。挂载它的组合还必须配置 storage hub、键值后端和 `@deepseek-ai/dsh-storage-domain`。

调用方为每次创建或状态转换提供稳定的 `operationId`。状态转换还要提供 `expectedRevision`；过期 revision 以 `MINING_STALE_REVISION` 失败，把一个 operation id 用于不同输入则以 `MINING_OPERATION_REUSED` 失败。成功的重试会返回首次调用产生的项目快照，即使后续操作已推进当前项目。

生命周期为 `draft` → `acquiring` → `reviewing` → `validating` → `awaiting-machine-review` → `awaiting-signoff` → `completed`。失败与取消是显式终态。重启恢复把活跃工作改为 `interrupted`；只有显式 `resume` 转换才恢复此前的活跃状态。完成态记录独立机器复核 id，以及调用访问层提供的已认证人工评审人 id。

`proposeFinding` 仅在项目处于验证阶段时接纳 `high` 或 `critical` 的释放后使用、越界、命令注入和远程拒绝服务问题。其证据必须是带产物引用的可复现动态确认，或包含入口点、危险操作、有序轨迹、必要前置条件及已排除替代解释的静态证明。`reviewFinding` 拒绝由证据生产运行自审。`signoffFinding` 记录已认证人工决定，`report` 派生出仅含两个复核阶段均接受的问题的视图；未复核和已拒绝问题只计入 `omittedFindings`。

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
| [`src/journal.ts`](src/journal.ts) | 串行变更、幂等、revision 检查与重启恢复 |
| [`src/domain.ts`](src/domain.ts) | 带版本的持久化记录 schema |
| [`src/error.ts`](src/error.ts) | 稳定失败码 |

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

- **本包尚不检查源码。** 此处尚未实现源码采集、不可变快照 manifest、C/C++ 分析、Python 命令注入执行、机器复核执行、认证和签核 UI；可信调用方通过受保护的服务方法提交其结果。
- **证据完整性是结构性的。** 服务要求每个证明字段并强制使用独立运行身份，但无法确定提交的事实或身份是否真实。沙箱验证器、复核 worker 和已认证 Remote 调用方必须提供这些事实。
- **该服务未进入默认 profile 或 bundle。** 运维人员必须显式把它与存储基础设施组合，目前没有 Web 界面消费它。
- **操作回执随项目保留。** 当前 journal 不压缩旧的幂等记录，因此含有大量状态转换的项目会保留这些结果快照。
- **本地路径与 Git 位置仅是声明。** 服务当前不会证明本地目录存在、解析 Git revision、检查脏工作区，也不会识别 submodule 与 Git LFS 覆盖缺口。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
