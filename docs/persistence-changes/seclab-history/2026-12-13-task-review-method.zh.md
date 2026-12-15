---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-13-task-review-method

[English](2026-12-13-task-review-method.md) | 中文

## 概述

Helper 策略增加可选的任务复核方式，独立于顾问开关和提示模式。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-13-task-review-method
baseline: false
changes:
  - root: "event:helper/policy"
    previous: "2026-12-10-security-workbench-integration"
    after: "955ace3c4c73646f4bbaa77de55253a542d408e56856311bdf2cd4a94b1de79c"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

顾问策略省略复核方式时，新读取器保留上一次选择。没有选择记录的旧会话在注册复核插件后默认使用本地校验。旧读取器沿用原有顾问设置并忽略附加字段，无法执行新的复核偏好。请配套使用更新后的宿主和复核插件。

<a id="verification"></a>
## 验证

Helper 和顾问运行时测试覆盖旧策略、检查点续放、继承会话、复核插件卸载，以及关闭顾问后的无工具模型复核。

<a id="dev-note"></a>
## 开发备注

无。
