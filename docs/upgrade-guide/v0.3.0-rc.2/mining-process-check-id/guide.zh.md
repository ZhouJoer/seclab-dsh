---
kind: upgrade-guide
description: "挖掘过程登记动作使用 checkId 指定父阶段。"
---

# 挖掘过程登记统一使用 checkId

[English](guide.md) | 中文

## 变更

`security_mining_process` 的 `register-analyzer`、`register-queue` 与 `register-variant` 动作现在使用 `checkId` 指定父阶段 check。记录动作原本已经使用 `checkId`，因此所有挖掘过程动作现在采用相同的字段名。`security_help` 也可以接收挖掘过程动作名称并返回所选 schema。

## 迁移

1. 在三个登记动作中把 `stageCheckId` 替换为 `checkId`，字段值仍使用原来的阶段 check ID。
2. 生成的调用不确定时，以登记动作名称调用 `security_help`，再把返回的动作传给 `security_mining_process`。
