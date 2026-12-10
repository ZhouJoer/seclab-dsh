---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-10-security-delegation-reminder

English | [中文](2026-12-10-security-delegation-reminder.zh.md)

## Summary

Adds the attribution-only message source kind plugin:security-delegation, recorded when security analysis steers a running delegation to persist its verdict before the deadline.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-10-security-delegation-reminder
baseline: false
changes:
  - root: "event:agent/inbox/spliced"
    previous: "2026-12-10-security-workbench-integration"
    after: "a577717a7deb60bb0a72cf20b2e9f227cac5b5cc6685df0bfb3cec12ffc2addf"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-12-10-security-workbench-integration"
    after: "297ad48872b54f7160cb066c70a7886ceedabe1ec38b7c1b940fb1c91b8600e8"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-12-10-security-workbench-integration"
    after: "d020a488b007acf678a088faac37874dbbdd7c0d454cef9f97324c212ec174b7"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-12-10-security-workbench-integration"
    after: "d9866a0c21c69681843a570971555bc9c3731297e650b62d054b649fde890726"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing records remain valid. The kind extends the merge-extensible message source union; readers fall through unknown source kinds by contract, so older readers treat the reminder as an ordinary user-role message. No existing kind, payload, or event discriminant changes.

<a id="verification"></a>
## Verification

pnpm exec vitest run packages/experimental/security-analysis: server suite 862 passed; delegation reminder path exercised through the settled review-binding tests.

<a id="dev-note"></a>
## Dev Note

None.
