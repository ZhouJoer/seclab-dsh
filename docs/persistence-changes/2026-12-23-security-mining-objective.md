---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-23-security-mining-objective

English | [中文](2026-12-23-security-mining-objective.zh.md)

## Summary

Adds a discriminated security-mining-objective source to the initial user message of each dedicated mining Session.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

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
## Compatibility

Existing records contain no new source and remain valid. Current V4 readers admit every nonempty producer-owned source kind, retain its metadata, and require merge-extensible consumers to fall through unknown kinds, so an older reader safely preserves this new message. The explicit kind and operationId let the new projection identify only its own objective without changing the Session header version.

<a id="verification"></a>
## Verification

pnpm --config.verify-deps-before-run=false exec vitest run packages/session/session-format-v3-to-v4/tests/message-sources.spec.ts packages/experimental/security-mining-controller/tests/projection.spec.ts packages/experimental/security-mining-controller/tests/controller.spec.ts --reporter=dot: 3 files and 15 tests passed.

<a id="dev-note"></a>
## Dev Note

None.
