---
description: "用于读取和推进固定安全挖掘 v2 生命周期的 Session 范围模型工具。"
kind: "package-reference"
---

# @deepseek-ai/dsh-security-mining-tools

[English](README.md) | 中文

## 概述

向模型提供两个 mining-v2 工具：`security_mining_scope` 读取绑定到当前 Session 的项目，`security_mining_run` 应用一个类型化固定生命周期操作。项目身份始终来自调用方 Agent Session。工具输入无法选择其他项目，也不能执行已认证的人工签核。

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

在根 Host 挂载 [`@deepseek-ai/dsh-security-mining-controller`](../security-mining-controller/README.zh.md) 后，在独立 `security-mining` Agent preset 中挂载此函数插件。

```yaml
- name: '@deepseek-ai/dsh-security-mining-tools'
  config:
    maxResultBytes: 262144
```

`security_mining_scope` 返回项目 revision 和状态、锁定扩展、发现项、分析器运行、动态验证运行、扩展尝试、审查批次，以及存在时的当前报告。`security_mining_run` 接受 `acquire`、`run-analyzer`、`run-extension`、`run-dynamic-validation`、`propose-finding`、`complete-analysis`、`complete-validation`、`review-findings` 和 `complete-machine-review`。每次变更根据 Session ID 和工具调用 ID 派生幂等键。`maxResultBytes` 会拒绝过大的结果，而不是静默截断项目事实。

-----

<a id="understand-the-implementation"></a>
## 了解实现

<details>
<summary>实现内部细节——点击展开</summary>

[`src/index.ts`](src/index.ts)注册两个工具，使用带判别字段的 zod 联合验证每个操作，派生操作身份，并以当前 Agent ID 调用 Controller。Controller 将该 Session 映射到项目并拥有全部持久变更。工具结果是规范 JSON，因此可以从 Session 日志重建。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [Mining Session controller](../security-mining-controller/README.zh.md)——Session 绑定、Remote API 和人工签核。
- [安全挖掘核心](../security-mining/README.zh.md)——操作语义和证据接纳。
- [工具编写](../../../docs/cookbook/adding-a-tool.zh.md)——工具结果和展示要求。

-----

<a id="model-experience"></a>
## 模型体验

### Mining scope 与 command

#### 模型看到什么

模型会看到 `security_mining_scope` 读取工具和带判别字段的 `security_mining_run` 命令工具的稳定 schema。Scope 输出在转换前给出当前生命周期状态和 revision。Command 输出返回该调用创建的准确持久项目、快照、运行、发现项或审查批次。Schema 和描述明确说明人工签核不可用。

#### Token 影响

preset 激活时，两个 schema 增加固定提示成本。Scope 和 command 调用会把参数和有界 JSON 结果追加到历史中。

#### KV Cache 影响

未变化的 schema 保留请求前缀。新的项目事实通过工具结果追加，不会重写较早的消息。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **需要独立 Session**——在 mining controller 未绑定的 Session 外调用会失败。
- **完整 scope 视图**——第一个版本返回一个有界完整视图，而不是分页的发现项和运行集合；部署应根据预期项目大小设置 `maxResultBytes`。
- **无人工签核**——最终决策只能通过已认证的 Controller Remote 方法执行。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者的工作上下文——点击展开</summary>

无。

</details>
