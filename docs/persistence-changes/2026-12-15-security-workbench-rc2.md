---
description: "Records a persistence type transition and its compatibility acknowledgement."
kind: persistence-change
---

# 2026-12-15-security-workbench-rc2

English | [中文](2026-12-15-security-workbench-rc2.zh.md)

## Summary

Integrates the Security workbench with the DSH 0.3.0-rc.2 message sources. The branch archive retains the earlier Helper, Advisor, delegation, review and tool argument records.

## Table of Contents

- [Declaration](#declaration)
- [Compatibility](#compatibility)
- [Verification](#verification)
- [Dev Note](#dev-note)

<a id="declaration"></a>
## Declaration

```yaml persistence-change
schemaVersion: 1
id: 2026-12-15-security-workbench-rc2
baseline: false
changes:
  - root: "event:advisor-jev/end"
    previous: null
    after: "20686cb8d3c4c9695cffa1b977d4359ade0a49a3c602819f651c30746b32537c"
    decision: same-version
  - root: "event:advisor-jev/start"
    previous: null
    after: "956fc811a25eb128e0fefdd69935e13c6cd885466428eb69181304eb247a79ff"
    decision: same-version
  - root: "event:agent/inbox/spliced"
    previous: "2026-11-25-latest-reminder-source"
    after: "2bc77f64312c87b33660debb37e8e7772e6aaf28980d8879981fdd39963cafc2"
    decision: same-version
  - root: "event:developer/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "bfe39e339cdbf04d5c90504a90e428f4ba64cc66baec655c385e5b98445a34aa"
    decision: same-version
  - root: "event:helper/auto-end"
    previous: null
    after: "7d14e49021273336b473a38d2a4ec06eabcedb9fd278522e0d8929c85c6a3364"
    decision: same-version
  - root: "event:helper/auto-start"
    previous: null
    after: "5213af0084150cd0c98f10f85cea07da08266983306dbd8b5509ea79e697d08c"
    decision: same-version
  - root: "event:helper/codex-trace"
    previous: null
    after: "f12574b201f3c42fb53289c254bcdb9c66ef94a9810094ebae794679f8be6f17"
    decision: same-version
  - root: "event:helper/end"
    previous: null
    after: "981edc915b5cff1dd70b832d6fea868aac2663de19d687d4aa1706d96eace38a"
    decision: same-version
  - root: "event:helper/policy"
    previous: null
    after: "955ace3c4c73646f4bbaa77de55253a542d408e56856311bdf2cd4a94b1de79c"
    decision: same-version
  - root: "event:helper/start"
    previous: null
    after: "9e1743f5f9e6caebffafb5012ad8d5b843a9c4fafade8ec79e56675bf56f4d68"
    decision: same-version
  - root: "event:session/title-llm-request"
    previous: "2026-11-25-latest-reminder-source"
    after: "5a94e1e15a822f2a043771606cf94bc7254ac261752f199621aac8720444de69"
    decision: same-version
  - root: "event:subagent-codex/tool"
    previous: null
    after: "f027250e1441d585d0155fab972fbe39e7bda9bb22d0c7cf3d01a93a3eb6874d"
    decision: same-version
  - root: "event:user/message"
    previous: "2026-11-25-latest-reminder-source"
    after: "af56227f91aeef39cb2ae648e56b5631bfc3cafac6cd5df4c3bfd0e399ec8ed7"
    decision: same-version
```

<a id="compatibility"></a>
## Compatibility

Existing V4 messages keep their content and source. Readers retain unfamiliar reminder kinds as ordinary message metadata. The additional sources grant no authority. Hosts without support for required Helper or Advisor events must refuse those sessions. Upgrade the Host and review plugin together. A missing review selection preserves the previous choice or uses local checks when the reviewer is registered. An older Host cannot enforce the new selection.

<a id="verification"></a>
## Verification

Four recorded security sessions replayed through the headless profile, covering the workbench, native citations, failed observations and offline capture. The existing V4 compatibility checkpoint and archived branch schemas remain unchanged.

<a id="dev-note"></a>
## Dev Note

None.
