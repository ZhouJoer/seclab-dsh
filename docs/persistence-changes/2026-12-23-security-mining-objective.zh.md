---
description: "记录持久化类型更改及其兼容性确认。"
kind: persistence-change
---

# 2026-12-23-security-mining-objective

[English](2026-12-23-security-mining-objective.md) | 中文

## 概述

为每个专属挖掘 Session 的初始用户消息新增带判别值的 security-mining-objective 来源。

## 目录

- [声明](#declaration)
- [兼容性](#compatibility)
- [验证](#verification)
- [开发备注](#dev-note)

<a id="declaration"></a>
## 声明

```yaml persistence-change
schemaVersion: 1
id: 2026-12-23-security-mining-objective
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-15-security-workbench-rc2"
    after: "acf806ce4a263e0bb0578374afb6a4bb8f3a223c67a4036cc625430e529ffbc1"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-15-security-workbench-rc2"
    after: "c145be095a7cfb7d2b9c3927a93f32588dd9dd2878116407543d4f2290f6d3ba"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-15-security-workbench-rc2"
    after: "2a16209bb4a5bc3a7011bba3b02ffdd2fd451da500888d60502e12cf6d2214af"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-15-security-workbench-rc2"
    after: "cd4da48299f574af7c182cbee034a16a0352644a5c778f64b15649039cb9f1db"
    decision: same-version
```

<a id="compatibility"></a>
## 兼容性

已有记录不含新来源，仍然有效。当前 V4 读取器接纳所有非空且由生产者拥有的来源 kind、保留其元数据，并要求可合并扩展的消费者对未知 kind 走默认分支，因此旧读取器可安全保留这类新消息。明确的 kind 和 operationId 让新 projection 只识别自身目标，无需提升 Session header 版本。

<a id="verification"></a>
## 验证

pnpm --config.verify-deps-before-run=false exec vitest run packages/session/session-format-v3-to-v4/tests/message-sources.spec.ts packages/experimental/security-mining-controller/tests/projection.spec.ts packages/experimental/security-mining-controller/tests/controller.spec.ts --reporter=dot：3 个文件、15 个测试通过。

<a id="dev-note"></a>
## 开发备注

无。
