---
kind: upgrade-guide
description: "Security workbench activity groups unverified tool names into one call count per direction."
---

# Activity counts each call once

English | [中文](guide.zh.md)

## Change

In `followActivity` frames, `usage` previously repeated a call's status for every tool name found in a command. Each direction now has at most one group with `verified: false` and an empty `tool`. Confirmed requests retain their tool names together. This applies to existing records without rewriting them.

## Migration

1. In clients of `followActivity`, label unverified groups independently of `tool`. Use `activityDetails` for individual names and check `verified` before attributing execution.
2. Check that the sum of `usage[].total` for each `checkpointId` equals the corresponding `calls[].total`, including when a single failed command mentions multiple tools.
