---
kind: upgrade-guide
description: "旧版安全工作台 Host 无法打开包含观察笔记、判断或分项清单记录的日志。"
---

# 安全工作台的检查点和判断版本

[English](guide.md) | 中文

## 变更

Host 可以读取旧检查点。可选的 `observations` 保存工具结果引文、所属 Session、结果事件序号、检查范围和未知项。日志还可保存 `judgment` 记录以及分项进展、验收和委派交接字段。旧版 Host 无法打开含这些新增内容的日志，即使 `observations` 是空列表。清空笔记或撤回判断后，早期提交仍保留。

未汇总的调用达到 `analysisProgressCalls` 次后，继续采集或委派前需保存进展。中止协调者回合会取消本轮启动的委派，保留已提交的证据。

登记清单时会检查当前项目及 Session 的项目选择是否有变化。其他项目可独立推进。`check` 会拒绝复制已登记的分项。多项共用证据时，调用保留首次明确关联的分项，只计一次。

复核插件改用[独立的任务设置](../../../persistence-changes/seclab-history/2026-12-13-task-review-method.zh.md)。升级后，积极顾问模式不再自动开启任务复核。请同时更新复核插件和宿主。

## 迁移

1. 停止 Host，备份整个 `$DSH_HOME/security` 目录及 SQLite 日志文件。如果 `security_workbench` 使用单独的存储，也要一并备份。
2. 同时升级 Host 和 Client，打开已有任务并核对检查点。省略 `observations` 可保留当前笔记，传 `[]` 可清空。对同一引文的解释有误时，在当前列表中替换。项目历史保留被替换和清空的笔记。旧摘要的判断及依赖关系需要显式添加。
3. 交接时用 `security_scope` 查看待满足的验收条件，核对上次摘要后的调用。引文记录观察，验收需要相应证据。继续工作时遵守现有权限及预算。
4. 多项任务尚无清单时，通过 `security_command` 的 `requirements` 动作一次登记，保留原文编号键。用 `security_progress` 更新分项。没有新证据仍继续同一项时，填写 `reassessment` 并更新 `next`。单目标任务无需登记清单。单目标长任务在检查点中声明一次 `singleObjective` 为真，不能借此跳过编号分项。
5. 提交失败后，沿用原 `requirement` 键修正结果。`evidenceIds` 和 `toolCallIds` 都传空数组，即可复用已验收的证据。仅在需要改变验收结论时使用 `reopen`，它也会重置下游检查。
6. 已启用复核插件的任务可在输入框旁选择复核方式。新任务和未选过方式的会话默认使用本地校验（`/review-method local`）。如需独立模型检查关键前提和最终结论，选择 `/review-method model`。如需模型检查关键前提、本地验收最终结果，选择 `/review-method combined`。切换顾问模式不会改变复核方式。采用本地验收时，检查 `limitations` 是否保留原有限制说明并注明最终结果未经模型复核。
7. 回退时停止 Host，另存新版存储，恢复升级前的备份。启动旧版 Host，核对备份日期时的任务和检查点。
