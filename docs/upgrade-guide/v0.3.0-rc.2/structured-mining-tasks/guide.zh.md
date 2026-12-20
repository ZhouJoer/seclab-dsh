---
kind: upgrade-guide
description: "挖掘任务保留结构化入口与过程状态，模型工具改用主机生成的执行身份。"
---

# 挖掘任务改用结构化过程状态

[English](guide.md) | 中文

## 变更

新建挖掘任务会在 engagement 上保留带版本的路径入口数据，并在 check 上保留分析器、队列项、源码变体与阶段数据。`analysisDirectory/process/*.md` 现在是这些记录的主机生成投影。当前版本可以读取不含这些可选数据的旧任务；当前版本写入新字段后，旧版本可能拒绝读取该任务。

模型可见工具也不再接收由模型填写的主机身份字段。`security_command` 只接收 `action`，`security_execute` 只接收 `planId`，`security_plan_mining` 从已登记 check 的资产推导 `sourceDir`。Cppcheck 必须绑定已登记的分析器 check，并使用独立的 XML 计划。任务结果通过 `security_complete` 提交。

## 迁移

1. 升级前停止正在运行的挖掘工作，并备份工程的 `.dsh/security` 目录。主机与 Web 客户端应一起升级。不要用旧版本打开已由新版本写入的挖掘任务；如需降级，请恢复升级前备份。
2. 更新录制的模型调用与集成，移除 `operationId`、`expectedRevision` 和 mining `sourceDir`。通过 `security_mining_process` 登记过程项，把返回的 check ID 传给 `security_plan_mining`，再仅用返回的 `planId` 调用 `security_execute`。
3. 新建或恢复挖掘任务，确认页面显示规范化源码路径与验证模式，并检查 `security_mining_process` 会更新 `analysisDirectory/process/` 下的四个文件。不要手工修改 journal 记录或这些投影。
