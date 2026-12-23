---
kind: upgrade-guide
description: "The security profile removes the historical Workbench mining tools and Docker toolbox environment in favor of Mining v2."
---

# Mining v2 replaces historical Workbench mining tools

English | [中文](guide.zh.md)

## Change

The security profile no longer exposes `security_mining_process`, `security_plan_mining`, or the `mining` environment backed by `dsh-security-toolbox:latest`. Existing historical Workbench mining projects remain readable and can supply intake for a new Mining v2 successor, but they cannot resume the retired execution flow.

New mining tasks use the dedicated `security-mining` Agent preset, `security_mining_scope`, and `security_mining_run`. Source inspection uses `security_mining_snapshot`, `security_mining_glob`, `security_mining_search`, and `security_mining_read`; general Workspace file tools are absent so task placement cannot replace the project snapshot as source. Docker is required only by an analyzer or validator whose deployment configuration names a Docker launcher; task creation, source capture, static proof, review, signoff, and report storage do not require the historical toolbox image.

## Migration

1. Remove calls to `security_mining_process` and `security_plan_mining` from custom prompts, skills, task definitions, and tool allowlists. Drive each project through `security_mining_scope` and the typed actions of `security_mining_run`; replace generic `read`, `glob`, or `grep` source calls with the four `security_mining_*` snapshot tools.
2. Remove overlays that select the `mining` security environment or build `dsh-security-toolbox:latest`. Configure each required Mining v2 analyzer or dynamic-validator adapter directly; keep Docker only for adapters whose launcher command is `docker`.
3. Open a historical project read-only and choose **New mining task** to create a successor when its title, objective, and source reference are still useful. The successor captures a new immutable source snapshot and does not copy historical evidence or execution state.
4. Create a new mining task and confirm that its dedicated Session exposes the six Mining tools but no generic Workspace file or execution tools. Confirm that the security workbench shows its Workspace and live lifecycle state, then acquire the source and check that `security_mining_snapshot` reports the selected project source.
