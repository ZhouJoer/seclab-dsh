---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-16-duplicate-tool-argument-location

[English](2026-12-16-duplicate-tool-argument-location.md) | 中文

## 概述

模型调用失败时可通过工具声明中的名称和参数路径定位重复的 JSON 字段。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-16-duplicate-tool-argument-location
baseline: false
changes:
  - root: "event:assistant/attempt"
    previous: "2026-09-16-session-format-v4"
    after: "232c03c0787cc2eaff5a97dd66e75b749b9f6065f4014489b71366fdb72deec9"
    decision: same-version
  - root: "event:assistant/message"
    previous: "2026-09-16-session-format-v4"
    after: "72dc48466fbd21de0e05cc2582368c908755061dea0a1f3207680878d1f4c3d0"
    decision: same-version
  - root: "event:llm/retry"
    previous: "2026-09-14-image-offload"
    after: "f68f6172def55b1787ff8abba65f6e538ee39a1d3490395f79e2e1d6e258751d"
    decision: same-version
  - root: "event:turn/end"
    previous: "2026-09-16-session-format-v4"
    after: "0f4f676b069b31b9a270d39258ff05cd7dbb0e57d527f3b38d0239b62bba60b8"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

Session v4 读取方仍按错误码处理失败。旧版忽略可选字符串 duplicateArgument，新版在旧记录缺少该字段时使用通用提示。该字段不含参数值，不改变工具分派或重试上限。

<a id="verification"></a>
## 验证

参数键、提供方完整参数和重试的 71 项测试通过，覆盖嵌套路径、缺失名称、交错片段、脱敏和单次纠正。tool-argument-correction 快照包含声明的路径。

<a id="dev-note"></a>
## 开发备注

无。
