---
kind: upgrade-guide
description: "Security mining 为每个项目锁定固定槽扩展计划，并在 storage domain 版本 3 中持久化阶段尝试。"
---

# Security mining 为每个项目锁定扩展计划

[English](guide.md) | 中文

## 变更

`CreateMiningProjectRequest` 接受显式扩展激活项。创建项目时会把精确 id、版本、依赖、已校验配置、schema 身份、权限、资源限制与顺序解析为持久化 `MiningExtensionPlan`。后续注册变化不会改变该计划。缺少已锁定实现时会产生持久化 `MINING_EXTENSION_UNAVAILABLE` 阶段结果，不会选择其他版本或跳过该阶段。

扩展使用固定的 `before-analysis`、`analysis`、`after-analysis`、`before-validation`、`validation`、`after-validation`、`before-review`、`after-review` 与 `after-report` 槽位。`defineMiningExtension` 保留槽位特定的输入输出类型；`registerExtension`、`extensionCatalog`、`runExtensionStage`、`stageRun` 与 `stageRuns` 分别提供注册、发现、执行和可从重启恢复的读取。扩展不能增加生命周期状态，也不能替换核心 finding 准入、机器复核、人工签核或报告准入。

`security_mining_v2` storage domain 会读取已发布的版本 1 与版本 2，且不改写其中的行，并在首次成功变更后写入版本 3。版本 3 新增项目锁定计划与持久化阶段运行记录。旧 writer 会拒绝已标记为版本 3 的 medium。

## 迁移

1. 使用稳定 branded id 与语义版本定义每个扩展。提供配置、输入和输出 schema、固定槽位、精确依赖、阻塞或建议模式、重试与恢复策略、声明权限、超时和并发限制。通过 `ctx.effect(() => ctx.securityMining.registerExtension(extension))` 注册。
2. 在 `CreateMiningProjectRequest.extensions` 中传入每个启用扩展及其 JSON 配置。项目创建后不要依赖当前注册目录；从 `project.extensionPlan` 读取精确锁定顺序与版本。
3. 使用 `runExtensionStage` 替代直接插件回调。每次尝试使用新的稳定 `operationId`；当锁定的重试策略允许时，在 `retryOf` 中指定先前的 `stageRun.id`。通过 `stageRun` 或 `stageRuns` 读取带标签的持久状态。
4. 把 `MINING_EXTENSION_UNAVAILABLE` 作为被阻塞的项目依赖处理。恢复精确锁定版本后提交显式重试。不要为已有项目替换为更新版本。
5. 部署前停止活跃 mining 工作，并备份存储数据与快照根目录。同时升级全部 writer，确认版本 1 与版本 2 行仍可读取，创建一个项目以标记版本 3，并且不要让旧 writer 重新连接更新后的 domain。
