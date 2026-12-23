---
description: "从历史 Workbench mining 任务进入 Mining v2 的操作者确认式仅输入桥接。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-security-mining-legacy-bridge

[English](README.md) | 中文

## 概述

在操作者确认转换后，从历史 Workbench mining 任务打开 Mining v2 创建页。桥接只把旧标题、目标、本地源码引用和不透明来源 ID 带入新入口。Mining v2 随后重新执行预检、创建独立 Session 并捕获新快照。旧证据、计划、执行、报告和副作用保持只读且不会复制。

## 目录

- [使用此包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用此包

将此桥接与历史 security workbench 和 Mining v2 创建 UI 一起挂载。

### 何时选择

只有在操作者仍需逐个迁移历史 Workbench mining 任务时才选择此包。当历史任务已不存在，或操作者应在没有预填旧元数据的情况下直接进入 Mining v2 时，请省略此包。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-client-ui-security-mining-legacy-bridge'
```

此包没有配置字段。它消费类型化的 `security.workbench.legacy-mining.actions` 单槽；没有该贡献时，普通 workbench 仍可使用。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

浏览器贡献确认转换，并把入口元数据转交给 Mining v2 创建槽。它不拥有 Host 服务，也不读取历史 Workbench 证据域。

| 源码 | 职责 |
| --- | --- |
| [`src/client/index.tsx`](src/client/index.tsx) | 浏览器操作、确认与 Mining v2 入口转交。 |
| [`src/index.ts`](src/index.ts) | Client 插件入口。 |

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Mining v2 Client UI](../client-ui-security-mining/README.zh.md) — 后继任务创建与进度。
- [Security workbench Client UI](../client-ui-security-analysis/README.zh.md) — 历史只读任务界面。
- [Mining Session controller](../security-mining-controller/README.zh.md) — 持久后继绑定与生命周期。

-----

<a id="model-experience"></a>
## 模型体验

### 已确认的后继入口

#### 模型看到什么

桥接按钮与确认文案只存在于浏览器。确认后，Mining v2 controller 会在独立 Session 中记录后继 `security-mining-objective` 和后续 Mining 工具活动；历史证据不会插入模型上下文。

#### Token 影响

桥接本身不增加模型 token。后继目标和后续 Mining 工具调用根据其记录文本与结果大小占用上下文。

#### KV Cache 影响

桥接不增加 system prompt 或工具 schema。后继 Mining Session 保持固定的提示与工具 schema 前缀。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **仅本地源码** — 只有已保存的本地源码路径可以预填本地目录后继任务；路径缺失时需由操作者在 Mining v2 表单填写。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

无。

</details>
