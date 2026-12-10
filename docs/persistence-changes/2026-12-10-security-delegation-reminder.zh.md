---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-10-security-delegation-reminder

[English](2026-12-10-security-delegation-reminder.md) | 中文

## 概述

新增仅归因的消息来源种类 plugin:security-delegation，安全分析在截止前提醒运行中的委派先持久化结论时记录。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-10-security-delegation-reminder
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-10-security-workbench-integration"
    after: "a577717a7deb60bb0a72cf20b2e9f227cac5b5cc6685df0bfb3cec12ffc2addf"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-10-security-workbench-integration"
    after: "297ad48872b54f7160cb066c70a7886ceedabe1ec38b7c1b940fb1c91b8600e8"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-10-security-workbench-integration"
    after: "d020a488b007acf678a088faac37874dbbdd7c0d454cef9f97324c212ec174b7"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-10-security-workbench-integration"
    after: "d9866a0c21c69681843a570971555bc9c3731297e650b62d054b649fde890726"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录仍然有效。该种类扩展的是可合并扩展的消息来源联合类型；按约定读取方对未知来源种类走默认分支，旧读取方会把提醒当作普通 user 角色消息。不改变任何既有种类、载荷或事件判别字段。

<a id="verification"></a>
## 验证

pnpm exec vitest run packages/experimental/security-analysis：服务端套件 862 项通过；委派提醒路径随评审绑定测试一并覆盖。

<a id="dev-note"></a>
## 开发备注

无。
