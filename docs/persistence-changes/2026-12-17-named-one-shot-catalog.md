---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-17-named-one-shot-catalog

English | [中文](2026-12-17-named-one-shot-catalog.zh.md)

## Summary

A version 3 subagent catalog row can carry a named one-shot child with a required label.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-17-named-one-shot-catalog
baseline: false
changes:
  - root: "event:subagent/catalog"
    previous: "2026-11-02-subagent-catalog-names"
    after: "5edaa04ac2b28da1e60852bb7b28776eeedf51aa68c3f5b476705e9200a2c56c"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing catalog rows remain valid. The child descriptor still determines whether continuation is allowed. Earlier strict readers reject the new mode and version combination before reconstructing the catalog. They cannot resume a one-shot child as a conversation.

<a id="verification"></a>
## Verification

The helper test compares the catalog mode with the child descriptor. The catalog tests reject a named one-shot entry without a label. History tests cover a stale address and a rejected parent.

<a id="dev-note"></a>
## Dev Note

None.
