---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-13-task-review-method

English | [中文](2026-12-13-task-review-method.zh.md)

## Summary

Helper policies may record the task review method separately from Advisor availability and prompting mode.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Readers preserve an earlier review selection when an Advisor policy omits the field. Existing sessions without a selection start with local checks when a reviewer is registered. Older readers continue using the unchanged Advisor fields and ignore the additional selection. They cannot enforce the new review preference, so use the updated Host and review plugin together.

<a id="verification"></a>
## Verification

Helper and Advisor runtime tests cover old policies, replay from a checkpoint, inherited sessions, reviewer removal and tool-free review with Advisor off.

<a id="dev-note"></a>
## Dev Note

None.
