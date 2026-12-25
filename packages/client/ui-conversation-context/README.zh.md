---
description: "展示当前会话信息、草稿状态和返回对话入口。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-conversation-context

[English](README.md) | 中文

桌面端和 Web 交互遵循[产品采集策略](../product-analytics/README.zh.md)。

## 概述

Web 组合默认加载这个浏览器插件，显示预留会话中的草稿标记和只读信息。全局面板盖住当前对话时，左栏提供返回按钮。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

进入预留的空白会话，未发送的文字或附件会让工作区旁显示**草稿**。工作区或模型选择提示优先于默认输入提示。从对话进入全局面板后，点击**返回对话**即可回到原会话。

宽屏能容纳两栏且右栏从未使用时，右侧会显示**当前会话**。扩展可以替换同一标签的标题和内容，卸载后恢复会话视图。窗口宽度不足 768 CSS 像素时默认收起。手动收起、其他标签和已保存布局优先。

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现细节，点击展开</summary>

[浏览器插件](src/client/index.ts) 在 `conversation.hero.status` 注册输入提示与草稿标记，在 `sidebar.panellist.after` 注册返回按钮，在 `sidebar.right.pane.tab` 注册只读页面。沿用 `conversation-info` 标识，已有布局可以继续识别该标签。

[Web 组合](../../bundle/web-app/cordis.patch.yml)负责安装。插件通过插槽读取会话目录和当前编辑器状态，右栏负责保存布局和管理键盘焦点。

</details>

-----

<a id="model-experience"></a>
## 模型体验

无。界面只读取显示状态，不发送消息，也不修改会话日志。

#### KV Cache 影响

无。本包不改变模型请求。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- 原会话不再被选中时，返回按钮会消失。全局面板打开期间重新加载插件，无法还原此前的导航来源。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明，点击展开</summary>

无。

</details>
