---
kind: upgrade-guide
description: "Security mining 改用意图级生命周期方法，并在存储域版本 2 中持久化验证、复核与报告记录。"
---

# Security mining 持久化完整审查生命周期

[English](guide.md) | 中文

## 变更

移除 `ctx.securityMining.transitionProject` 与直接 `reviewFinding` 提交。服务现在为固定生命周期中的每个意图公开一个类型化方法，生成报告与机器工作身份，并在推进前校验同项目持久化记录。分析器、动态验证、复核批次、复核运行与报告记录共享服务生命周期；重启会把运行中记录标记为已中断，继续执行需要显式恢复项目或重试运行。

`runDynamicValidation` 现在返回 `MiningDynamicValidationRun`，`reviewFindings` 返回 `MiningReviewBatch`。报告在 `completeValidation` 时持久化，并在机器复核与人工签核更新内容摘要、精确问题集合及生成依据时保留同一 id。Markdown 渲染是该记录的纯投影。

`security_mining_v2` 存储域读取已发布版本 1 时不会改写现有行，并在首次成功变更后写入版本 2。版本 1 writer 会拒绝已经标记为版本 2 的存储域。

## 迁移

1. 用 `startAcquisition`、`completeAcquisition`、`completeAnalysis`、`completeValidation`、`completeMachineReview`、`completeSignoff`、`failProject`、`cancelProject` 与 `resumeProject` 替换通用状态转换。移除调用方创建的 `reportId` 与 `reviewId`；把 `reviewFindings` 返回的持久化批次 id 传给 `completeMachineReview`，并且只把已认证参与者 id 传给 `completeSignoff`。
2. 用通过 Cordis effect 注册的 `MiningReviewWorkerAdapter` 替换直接 `reviewFinding` 调用，再调用 `reviewFindings`。通过 `reviewBatch`、`reviewBatches`、`reviewRun` 与 `reviewRuns` 读取可从重启中恢复的状态。使用相同 operation id 重试已中断或部分应用的批次；在该重试结束前，其他批次保持阻止状态。
3. 为 `runDynamicValidation` 增加 `operationId` 与 `projectId`，移除 `snapshotId`，并检查返回运行的带标签 `state`。只提交来自同项目已完成运行的证据。重试失败、取消或中断运行时，使用新 operation 并在 `retryOf` 中提供原运行 id。
4. 为 `runAnalyzer` 增加 `projectId`；失败、取消或中断后使用 `retryOf` 发起新尝试。绑定快照必须属于该项目。
5. 把 `report(projectId)` 视为持久化读取；它在 `completeValidation` 前不可用。使用返回的服务生成报告 id 保存引用；当项目 id 不是查询键时使用 `reportById`。
6. 部署前停止活跃 mining 工作，并备份存储数据与快照根目录。同时升级所有 writer。确认已发布版本 1 项目仍可读取，创建或推进一个项目以标记版本 2，并且不要用旧 writer 打开已更新存储域。
