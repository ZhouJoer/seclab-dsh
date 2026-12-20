---
kind: upgrade-guide
description: "Security workbench activity groups unverified tool names into one call count per direction."
---

# Activity counts each call once

English | [中文](guide.zh.md)

## Change

In `followActivity` frames, `usage` previously repeated a call's status for every tool name found in a command. Each unverified call now belongs to one group with `verified: false` and an empty `tool`. New shell requests also carry `shell` (`pwsh` or `bash`). Historical records without that field stay in the unnamed group. Confirmed requests retain their tool names together.

## Migration

1. Key groups by `checkpointId`, `verified`, `tool` and optional `shell`. Label the requested interpreter when known. Names in `activityDetails` require `verified` before attributing execution.
2. Check that the sum of `usage[].total` for each `checkpointId` equals the corresponding `calls[].total`, including when a single failed command mentions multiple tools.
3. Treat optional `requestErrors` as a subset of both `failed` and `incomplete`, `truncated` as a subset of `incomplete`, and `withStderr` as a subset of `completed`. These counts add no calls.
