---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-17-named-one-shot-catalog

[English](2026-12-17-named-one-shot-catalog.md) | 中文

## 概述

版本 3 的子代理目录可以记录具名的一次性子会话，必须包含标签。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-17-named-one-shot-catalog
baseline: false
changes:
  - root: "event:subagent/catalog"
    previous: "2026-11-02-subagent-catalog-names"
    after: "5edaa04ac2b28da1e60852bb7b28776eeedf51aa68c3f5b476705e9200a2c56c"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有目录记录仍然有效。是否允许继续会话仍由子会话描述符决定。旧版严格读取器在重建目录前拒绝新的模式与版本组合，无法将一次性子会话恢复为可继续的会话。

<a id="verification"></a>
## 验证

顾问测试对照目录模式与子会话描述符。目录测试拒绝缺少标签的具名一次性条目。历史测试覆盖过期地址和错误父会话。

<a id="dev-note"></a>
## 开发备注

无。
