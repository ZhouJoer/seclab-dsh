---
kind: upgrade-guide
description: "安全工作台按研究方向汇总未确认工具身份的调用，每次调用只计一次。"
---

# 活动统计按调用次数计数

[English](guide.md) | 中文

## 变更

`followActivity` 返回的 `usage` 原先会把同一次调用的状态分别记到命令提及的每个工具上。现在每次未确认工具身份的调用只进入一个组，`verified: false`，`tool` 为空字符串。新记录还会标明请求的 `shell`（`pwsh` 或 `bash`）。没有该字段的历史记录保留在未命名组。已确认的请求将工具名称保留在同一组中。

## 迁移

1. 按 `checkpointId`、`verified`、`tool` 和可选的 `shell` 区分各组。已知解释器时显示其名称。通过 `activityDetails` 读取各次调用提及的名称，根据 `verified` 判断能否确认工具身份。
2. 按 `checkpointId` 汇总 `usage[].total`，确认结果与对应的 `calls[].total` 一致。即使一条失败的命令提及多个工具，二者也应相等。
3. 可选计数 `requestErrors` 已计入 `failed` 和 `incomplete`，`truncated` 已计入 `incomplete`，`withStderr` 已计入 `completed`。这些计数不增加调用总数。
