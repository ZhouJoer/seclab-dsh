---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-10-security-workbench-integration

[English](2026-12-10-security-workbench-integration.md) | 中文

## 概述

在上游合并后，集成 Security 工作台的 Helper 与 Advisor 事件，以及分析预算、任务上下文、Advisor、恢复和方法归因种类。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-10-security-workbench-integration
baseline: false
changes:
  - root: "event:advisor-jev/end"
    previous: null
    after: "20686cb8d3c4c9695cffa1b977d4359ade0a49a3c602819f651c30746b32537c"
    decision: same-version
  - root: "event:advisor-jev/start"
    previous: null
    after: "956fc811a25eb128e0fefdd69935e13c6cd885466428eb69181304eb247a79ff"
    decision: same-version
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-24-todo-reminder-source"
    after: "5ed818519588ec5bccb8038339dd98a82e0d24db0c32d36e554c6cadb16781e6"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "f16088cd26150b01c7d6c504e71ac2b946f67f3bc0c95be723a98bacf1fd5997"
    decision: same-version
  - root: "event:helper/auto-end"
    previous: null
    after: "7d14e49021273336b473a38d2a4ec06eabcedb9fd278522e0d8929c85c6a3364"
    decision: same-version
  - root: "event:helper/auto-start"
    previous: null
    after: "5213af0084150cd0c98f10f85cea07da08266983306dbd8b5509ea79e697d08c"
    decision: same-version
  - root: "event:helper/codex-trace"
    previous: null
    after: "f12574b201f3c42fb53289c254bcdb9c66ef94a9810094ebae794679f8be6f17"
    decision: same-version
  - root: "event:helper/end"
    previous: null
    after: "981edc915b5cff1dd70b832d6fea868aac2663de19d687d4aa1706d96eace38a"
    decision: same-version
  - root: "event:helper/policy"
    previous: null
    after: "2ace9654216e50a8b81b998999e43986a8270ba6027cc473a7d33dc97894f2c8"
    decision: same-version
  - root: "event:helper/start"
    previous: null
    after: "9e1743f5f9e6caebffafb5012ad8d5b843a9c4fafade8ec79e56675bf56f4d68"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-24-todo-reminder-source"
    after: "8e4177ae8b34777ba5c80245b5c2e277fe0e7980383a0d8cc0d37eeb1545b8f6"
    decision: same-version
  - root: "event:subagent-codex/tool"
    previous: null
    after: "f027250e1441d585d0155fab972fbe39e7bda9bb22d0c7cf3d01a93a3eb6874d"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-24-todo-reminder-source"
    after: "c8fd4919166d9cfd8d581bb53a3a7744305919fb74c7d18a0c085e4b6563f8f6"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

现有日志保持不变。没有生产插件的读取器将新的归因种类及其 JSON 元数据保留为普通消息上下文。这些 source 不授予权限，也不需要新的重放解释。

<a id="verification"></a>
## 验证

持久化历史生成器将合并后 HEAD 的转换分类为同版本变更，并验证了其线性前驱链。

<a id="dev-note"></a>
## 开发备注

无。
