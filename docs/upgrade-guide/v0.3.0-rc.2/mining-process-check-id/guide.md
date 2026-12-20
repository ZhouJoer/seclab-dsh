---
kind: upgrade-guide
description: "Mining process registration actions use checkId for their parent stage."
---

# Mining process registration uses checkId

English | [中文](guide.zh.md)

## Change

The `register-analyzer`, `register-queue` and `register-variant` actions of `security_mining_process` now use `checkId` for the parent stage check. Record actions already used `checkId`, so every mining-process action now uses the same field name. `security_help` also accepts mining-process action names and returns their selected schema.

## Migration

1. Replace `stageCheckId` with `checkId` in the three registration actions. Keep the same stage-check value.
2. If a generated call is uncertain, request `security_help` with the registration action name and pass the returned action to `security_mining_process`.
