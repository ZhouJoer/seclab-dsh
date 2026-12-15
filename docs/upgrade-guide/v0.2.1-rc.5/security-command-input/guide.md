---
kind: upgrade-guide
description: "Scripts calling the security_command model tool must pass the command object directly."
---

# Structured security command arguments

English | [中文](guide.zh.md)

## Change

The `security_command` tool now accepts the object that `security_help` describes. Integrations that wrap an encoded command in a `command` string must update their tool calls. The workbench Web API and saved sessions retain their formats.

The model runtime rejects duplicate JSON keys within a tool argument object. Previously a provider could silently keep only the last value. The retry plugin can request one correction per step, including in always mode.

## Migration

1. In scripts and tool fixtures, replace `{ command: JSON.stringify(input) }` with `input`. Keep `operationId`, `expectedRevision` and `action` at the top level.
2. Send each field once per object. Use separate calls for separate updates.
3. Check the arguments against `security_help` for the intended action. Confirm that a successful update returns a committed revision. Keep the same operation ID only for an identical retry.
