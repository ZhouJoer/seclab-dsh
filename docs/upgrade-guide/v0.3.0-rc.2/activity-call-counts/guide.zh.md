---
kind: upgrade-guide
description: "安全工作台按研究方向汇总未确认工具身份的调用，每次调用只计一次。"
---

# 活动统计按调用次数计数

[English](guide.md) | 中文

## 变更

`followActivity` 返回的 `usage` 原先会把同一次调用的状态分别记到命令提及的每个工具上。现在每个研究方向最多有一组 `verified: false` 的记录，其 `tool` 为空字符串。已确认的请求将工具名称保留在同一组中。历史记录适用相同的统计规则，无需改写。

## 迁移

1. 使用 `followActivity` 的客户端请为未确认组单独设置标签。通过 `activityDetails` 读取各次调用提及的名称，根据 `verified` 判断能否确认工具身份。
2. 按 `checkpointId` 汇总 `usage[].total`，确认结果与对应的 `calls[].total` 一致。即使一条失败的命令提及多个工具，二者也应相等。
