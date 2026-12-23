---
description: "从历史 Workbench mining 任务进入 Mining v2 的操作者确认式仅输入桥接。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-security-mining-legacy-bridge

[English](README.md) | 中文

## 概要

此实验性客户端插件在历史 Workbench mining 只读页面提供一个操作入口。该入口只把旧任务的名称、目标、源码引用和不透明来源 ID 带入 Mining v2 创建页。Mining v2 会重新预检、创建独立 Session 并重新捕获快照。

桥接不会读取或复制旧证据、检查、计划、执行、报告或副作用。它不拥有 Host 服务，也不导入任一产品的运行时。

## 配置与扩展点

此包没有配置。它消费类型化的 `security.workbench.legacy-mining.actions` 单槽；没有该贡献时，普通工作台仍可使用。

## 模型体验

按钮和确认文案只存在于浏览器。确认后，Mining v2 控制器会把目标和后续工具活动记录到专属 Session。

## 已知限制与后续工作

只有已保存的本地源码路径可以预填本地目录后继任务；路径缺失时需由操作者在 Mining v2 表单填写。
