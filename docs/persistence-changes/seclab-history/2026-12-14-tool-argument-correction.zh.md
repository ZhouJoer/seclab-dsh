---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-14-tool-argument-correction

[English](2026-12-14-tool-argument-correction.md) | 中文

## 概述

丢弃含重复工具参数的响应后，重试插件可以向 user/message 追加来源为 tool-argument-correction 的提示。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-14-tool-argument-correction
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-10-security-delegation-reminder"
    after: "dcab1e76193c52d783e5ac6a35402c78f3ea5b89b73e5e571ebd2ae71bdf32b5"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-10-security-delegation-reminder"
    after: "d7daa691334b3b4c7622355ec6e8d765c2116fa0112e399aea4843ca0bde5e8f"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-10-security-delegation-reminder"
    after: "2dd51cd6991297cd0bfbcb6fec7c303f71ee7a03a0bb18754d06178a1ecf8875"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-10-security-delegation-reminder"
    after: "be7b594553cca29b69ee1a070565dd19b6ee6bedcb75c372234e11615fd147c1"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

新来源沿用已有的 notice 形式和文本内容。MessageSourceMap 的读取方允许未知来源，并保留原消息内容。旧会话没有这种提示，无需转换。重试投影从已有的 llm/retry 事件重建每步的纠正标记。

<a id="verification"></a>
## 验证

llm-retry 测试覆盖提示持久化、下次请求携带提示、丢弃失败调用及每步最多一次纠正。四项安全工作台无密钥会话回放通过。

<a id="dev-note"></a>
## 开发备注

无。
