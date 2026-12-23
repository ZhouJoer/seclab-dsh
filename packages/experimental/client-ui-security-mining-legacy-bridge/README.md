---
description: "Operator-confirmed intake-only bridge from historical Workbench mining tasks to Mining v2."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-security-mining-legacy-bridge

English | [中文](README.zh.md)

## Summary

This experimental Client plugin contributes one action to the historical Workbench mining read-only view. The action opens Mining v2 creation with the old title, objective, source reference, and opaque origin ID. Mining v2 performs a new preflight, creates a dedicated Session, and captures a new snapshot.

The bridge never reads or copies old evidence, checks, plans, executions, reports, or side effects. It owns no Host service and imports neither product runtime.

## Configuration and extension points

The package has no configuration. It consumes the typed `security.workbench.legacy-mining.actions` single slot; the general workbench remains usable without this contribution.

## Model Experience

The button and confirmation copy are browser-only. After confirmation, the Mining v2 objective and subsequent tool activity are recorded by the Mining v2 controller in its dedicated Session.

## Known Limitations and Deferred Work

Only a saved local source path can prefill a local-directory successor. Missing paths require operator input in the Mining v2 form.
