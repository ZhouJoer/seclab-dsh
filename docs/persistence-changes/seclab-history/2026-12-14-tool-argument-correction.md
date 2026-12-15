---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-14-tool-argument-correction

English | [中文](2026-12-14-tool-argument-correction.zh.md)

## Summary

The retry plugin can append a tool-argument-correction notice to user/message after discarding an ambiguous model response.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-14-tool-argument-correction
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-10-security-delegation-reminder"
    after: "dcab1e76193c52d783e5ac6a35402c78f3ea5b89b73e5e571ebd2ae71bdf32b5"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-10-security-delegation-reminder"
    after: "d7daa691334b3b4c7622355ec6e8d765c2116fa0112e399aea4843ca0bde5e8f"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-10-security-delegation-reminder"
    after: "2dd51cd6991297cd0bfbcb6fec7c303f71ee7a03a0bb18754d06178a1ecf8875"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-10-security-delegation-reminder"
    after: "be7b594553cca29b69ee1a070565dd19b6ee6bedcb75c372234e11615fd147c1"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

The new source kind uses the existing notice form and text content. MessageSourceMap readers accept unfamiliar producer kinds and retain the same user message content. Earlier sessions contain no such notice and need no conversion. The retry projection rebuilds its per-step correction flag from existing llm/retry events.

<a id="verification"></a>
## Verification

The llm-retry tests exercise the persisted notice, its inclusion in the next request, omission of failed calls, and the one-correction limit. Four keyless security workbench session replays passed.

<a id="dev-note"></a>
## Dev Note

None.
