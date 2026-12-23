---
kind: upgrade-guide
description: "可执行 Workbench mining 及其创建 Remote 由 Mining v2 替代，历史任务变为只读。"
---

# 将 Workbench mining 集成迁移到 Mining v2

[English](guide.md) | 中文

## 变更

`@deepseek-ai/dsh-experimental-security-analysis/mining` 不再注册可执行的 `MiningProvider`；其发布入口和 profile 中的 `security-mining` 行会作为诊断兼容 shim 保留一个版本。`securityWorkbench.preflightMining` 已删除，`securityWorkbench.startAnalysis` 不再接受 `mining`，普通分析的新模块选择也会拒绝历史 `mining` ID。已有 Workbench mining 项目、报告、证据和 Session 对话仍可读取，但继续提示、恢复、重启、修改、provider 执行、归档和永久删除都会以 `LEGACY_MINING_READ_ONLY` 失败。

新的 mining 工作使用 `@deepseek-ai/dsh-security-mining` 和 `@deepseek-ai/dsh-security-mining-controller`，每个项目拥有独立 Session，并重新捕获不可变源码快照。Web profile 会把现有 Mining 入口路由到 `@deepseek-ai/dsh-client-ui-security-mining`。可选的旧版桥接只把旧名称、目标、源码引用和不透明来源 ID 带入需要操作者确认的后继任务表单。

`security_mining_sessions` 存储域现在写入版本二，并继续读取版本一。缺少 Session 的早期 Mining v2 项目仍可读取，也会出现在 `securityMining.unbound` 中；启动过程不会重写它们。操作者确认现有锁定扩展计划后，可显式调用 `securityMining.adopt` 补充独立 Session。

## 迁移

1. 删除对 `securityWorkbench.preflightMining` 的调用，并从 `securityWorkbench.startAnalysis` 请求中删除 `mining` 字段和 `mining` 模块 ID。`startAnalysis` 只用于普通安全分析。
2. 先挂载 `@deepseek-ai/dsh-security-mining`，再挂载 `@deepseek-ai/dsh-security-mining-controller`；使用 `securityMining.preflight`、`securityMining.create` 和通过 `securityMining.run` 提交的 `acquire` 动作替代 mining 创建，并保留返回的独立 Session ID。
3. Web 组合中，在 `@deepseek-ai/dsh-experimental-client-ui-security-analysis` 之后挂载 `@deepseek-ai/dsh-client-ui-security-mining`。需要显示操作者确认式后继入口时，再挂载 `@deepseek-ai/dsh-client-ui-security-mining-legacy-bridge`。
4. 不要重写或删除历史 Workbench mining 存储。只读打开报告与证据，或创建 v2 后继任务，并确认它拥有新的项目 ID、Session ID 和快照。
5. 如果 `securityMining.unbound` 列出早期 v2 项目，请检查其锁定扩展计划，并使用新的稳定 operation 和 Session ID 调用 `securityMining.adopt`。不要通过编辑存储来伪造绑定。
6. 运行 `dsh --profile security --dump-config`，确认存在 `security-mining-v2` core 和 controller 行。分别创建一个普通分析任务和一个 Mining v2 任务；确认后者打开独立 Session，旧任务继续运行时返回 `LEGACY_MINING_READ_ONLY`。
