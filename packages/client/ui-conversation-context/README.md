---
description: "Show the current conversation, unsent drafts and the way back to chat."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-conversation-context

English | [中文](README.zh.md)

Desktop and Web interactions follow the [product analytics policy](../product-analytics/README.md).

## Summary

The Web bundle loads this browser plugin to display a reserved conversation’s draft status and read-only details. A return button appears when a global panel covers the selected chat.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Open a blank reserved conversation to see **Draft** beside the workspace when text or attachments are waiting. A workspace or model requirement takes precedence over the input hint. Open a global panel from a chat and choose **Back to chat** to reveal the same Session.

An unused right sidebar shows **Current conversation** on wide screens with room for both columns. An extension can replace the title and body of the same tab. Unloading it restores the conversation view. Below 768 CSS pixels it starts closed. Manual closure, other tabs and saved layouts take precedence.

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation details</summary>

[The browser plugin](src/client/index.ts) registers the composer hint and marker at `conversation.hero.status`, the return row at `sidebar.panellist.after`, and the read-only body at `sidebar.right.pane.tab`. It retains the `conversation-info` page kind so stored layouts can resolve the tab.

The [Web bundle](../../bundle/web-app/cordis.patch.yml) owns installation. The plugin reads the Session catalog and the current editor through slot hooks. The sidebar owns layout storage and keyboard focus.

</details>

-----

<a id="model-experience"></a>
## Model Experience

None, as these controls read presentation state without sending a message or changing the Session log.

#### KV Cache effect

None. This package leaves model requests unchanged.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- The return button disappears if the original Session is no longer selected. Reloading the plugin while a panel is open cannot recover an earlier navigation origin.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers</summary>

None.

</details>
