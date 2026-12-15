---
kind: upgrade-guide
description: "调用 security_command 模型工具的脚本需要直接传入命令对象。"
---

# 安全分析命令的结构化参数

[English](guide.md) | 中文

## 变更

`security_command` 现在直接接受 `security_help` 描述的对象。把命令编码为 `command` 字符串的集成需要更新工具调用。工作台 Web API 和已保存的会话格式保持不变。

模型运行时会拒绝同一个工具参数对象中的重复 JSON 键。此前提供方可能只保留最后一个值。重试插件每步最多请求一次纠正，包括始终重试模式。

## 迁移

1. 在脚本和工具测试数据中，将 `{ command: JSON.stringify(input) }` 改为 `input`。顶层保留 `operationId`、`expectedRevision` 和 `action`。
2. 每个对象内的字段只写一次。多次更新分别调用。
3. 用目标动作的 `security_help` 核对参数。确认更新成功后回执包含已提交的修订号。只有重试同一操作时才复用原操作 ID。
