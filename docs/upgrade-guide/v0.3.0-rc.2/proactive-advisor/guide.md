---
kind: upgrade-guide
description: "Proactive workbench sessions can now spend Advisor quota automatically on sustained stalls."
---

# Automatic consultations in proactive mode

English | [中文](guide.zh.md)

## Change

The security workbench previously prompted the main model to ask for help. With `/advisor proactive`, a sustained stall after substantial main-model output and multiple successful checks can now start one automatic consultation per user request. Failed commands alone do not qualify. The configured Advisor receives a bounded objective and excerpts and can use its read-only tools. A consultation can consume provider quota across several model requests even with local task review. Automatic consultations using saved API settings share the manual read limits.

## Migration

1. Use `/advisor normal` to keep manual consultations only, or `/advisor off` to disable Advisor. Set the same preference for new sessions in Advisor settings. The task review method is independent.
2. To retain automatic help, check the saved model, provider and effort. Review the [trigger and limits](../../../../packages/experimental/security-profile/README.md#use-this-package). In the session history, confirm that an automatic Advisor call uses the saved model and that its advice reaches the parent as a separate notice.
