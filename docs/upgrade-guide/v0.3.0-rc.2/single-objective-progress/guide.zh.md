---
kind: upgrade-guide
description: "协调者声明单目标后，analysisProgressCalls 不再要求定期保存进展。"
---

# 单目标任务的进展保存

[English](guide.md) | 中文

## 变更

工作台原先每累计 `analysisProgressCalls` 次未汇总调用就要求保存进展，单目标任务也一样。现在检查点记录 `singleObjective: true` 后，该任务可连续进行。后续登记的清单优先于原有单目标声明。范围、审批和预算检查仍然生效。

## 迁移

1. 保留 `cordis.yml` 中的 `analysisProgressCalls`，用于范围声明和清单更新。单目标任务在证据或下一步发生变化时保存检查点。原有检查点仍可读取。
2. 如果集成程序按提醒次数统计保存进展的次数，请改用检查点的提交回执。确认单目标任务达到阈值后可以继续，仍有待办项的清单会要求保存进展。
