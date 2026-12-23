---
kind: upgrade-guide
description: "安全分析模块与任务清单改为由注册表生成，security_workbench 存储域写入版本 2。"
---

# 安全分析改用注册表清单

[English](guide.md) | 中文

## 变更

`AnalysisModuleId` 原为封闭字符串联合，导出的 `analysisModules` 数组包含 Workbench mining。现在它是由 `analysisModuleIdSchema` 解析的开放 branded 标识；`analysisModules` 只包含五个活动普通分析模块。`WorkbenchConfiguration` 现在必须包含活动 `modules` 与 `tasks` 描述符数组。插件可以贡献模块和任务描述符，但 Workbench 角色以及证据、复核与报告的归属保持固定。

`security_workbench` 存储域读取已发布的版本 1 时不会改写，并在首次成功变更后写入版本 2。版本 1 writer 会拒绝已经标记为版本 2 的存储域。

## 迁移

1. 在配置或持久化输入边界，使用 `analysisModuleIdSchema.parse`、`analysisTaskIdSchema.parse` 和 `analysisStepIdSchema.parse`，不要直接构造 `AnalysisModuleId`、`AnalysisTaskId` 与 `AnalysisStepId`。
2. 更新 `WorkbenchConfiguration` 的消费方和 fixture，读取 `modules` 与 `tasks`。根据这些描述符显示活动选项，不要使用客户端本地模块或任务枚举，也不要把 `mining` 加入普通分析清单。
3. 在一个 Cordis effect 中按依赖顺序注册插件的模块描述符、provider 与任务定义，并按相反顺序撤销。扩展规则见[安全分析包参考](../../../../packages/experimental/security-analysis/README.zh.md)。
4. 同时部署更新后的 Host 与客户端。确认已有任务可以打开、`configuration` 返回两个描述符数组，并且插件所有者卸载后，其任务会从发现结果消失。升级前备份数据目录；更新后的 Host 变更 `security_workbench` 存储域后，不要再用旧二进制打开它。
