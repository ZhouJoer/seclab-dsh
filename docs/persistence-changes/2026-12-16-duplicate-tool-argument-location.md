---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-16-duplicate-tool-argument-location

English | [中文](2026-12-16-duplicate-tool-argument-location.zh.md)

## Summary

LLM failures can identify a repeated JSON field by its declared tool and argument path.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-16-duplicate-tool-argument-location
baseline: false
changes:
  - root: "event:assistant/attempt"
    previous: "2026-09-16-session-format-v4"
    after: "232c03c0787cc2eaff5a97dd66e75b749b9f6065f4014489b71366fdb72deec9"
    decision: same-version
  - root: "event:assistant/message"
    previous: "2026-09-16-session-format-v4"
    after: "72dc48466fbd21de0e05cc2582368c908755061dea0a1f3207680878d1f4c3d0"
    decision: same-version
  - root: "event:llm/retry"
    previous: "2026-09-14-image-offload"
    after: "f68f6172def55b1787ff8abba65f6e538ee39a1d3490395f79e2e1d6e258751d"
    decision: same-version
  - root: "event:turn/end"
    previous: "2026-09-16-session-format-v4"
    after: "0f4f676b069b31b9a270d39258ff05cd7dbb0e57d527f3b38d0239b62bba60b8"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Session v4 readers still route failures by code. Earlier readers ignore the optional duplicateArgument string. Current readers use a generic notice when an earlier writer omitted it. The field carries no argument values and changes neither tool dispatch nor retry limits.

<a id="verification"></a>
## Verification

The tool argument key, completed provider argument and retry suites passed 71 tests covering nested paths, unnamed calls, interleaved fragments, redaction and a single correction. The tool-argument-correction snapshot includes the declared path.

<a id="dev-note"></a>
## Dev Note

None.
