---
description: "Optional security workbench composition."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-client-ui-security-analysis

English | [中文](README.zh.md)

## Summary

Start a security analysis from New chat or the workbench without sending an initial message. Reopen the exact workbench from its sidebar shield or conversation header while the task overview, native chat, and historical conversations remain attached. Mining v2 renders through an optional contribution; historical Workbench mining tasks remain read-only and can open an operator-confirmed successor through the typed legacy bridge. Use the workbench to navigate source, materials, environments, progress, findings, evidence, and reports.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

Workspace tasks inspect source directly with the native file and search tools. **Open workspace chat** opens the associated conversation; its native Files page browses the current working directory. The task displays the workspace path without copying or monitoring its tree. **Add materials** accepts explicit uploads, pasted text and Host paths. Imported and historical materials retain their saved previews. Reports preserve only cited code fragments and their source locations. Rename through the native sidebar conversation menu. Removal stops work and retains historical evidence and reports; **Removed tasks** offers restoration. Restored tasks remain paused until explicitly resumed.

The Toolbox selects installations per configured local or managed Docker environment and optionally pins an execution environment per adapter. Local installations offer a Host file picker; Docker installations accept container paths. Save checks the installation before applying it and reports completion through the shared notification surface. Inspection does not start containers, install software or pull an image. Filter by operation to compare radare2, r2ghidra and Ghidra Headless. Switching environments disables the old controls immediately. Retry a failed load from the selector. A filtered check sends compatible tools in one request for the selected environment. Shared dependencies and container status are checked once per batch.

In chat, **Tools & progress** shows the objective, current direction, conclusions, next action, pending work and default offline tool selections. Expand the verification scope to read saved limitations. Shell cards and details show the requested program alongside PowerShell or Bash when the command starts with a recognized program. Other scripts keep their interpreter label. **Other calls** includes unverified requests without that information. Each call counts once. Details show candidate tools. Shell status covers the outer command. The sidebar distinguishes request errors, confirmed truncation, unverified output and successful commands with stderr. Turn briefs show exploration usage when available. Expand a direction for the requested environment, duration and evidence. The sidebar flags later calls and changes to open records.

The workbench opens Overview and exposes Materials, Findings, Evidence and Reports as its primary tabs. More contains investigation, activity, HTTP, laboratories and improvements. Task settings contain module selection, optional context and environment controls. Manual module selections use revision-checked updates; failed saves retain the draft and show the error.

Research activity includes a compact, expandable skill-usage list. It reads committed task Sessions on demand, combines reads by skill name and omits unused catalog entries and zero counts. Successful model reads and explicit invocations share a read count; failed reads appear separately. Unavailable history is reported without discarding successfully loaded rows.

-----

<a id="use-this-package"></a>
## Use this package

The progress sidebar numbers deliverables in checklist order and counts accepted required items. Each row shows its status, unmet prerequisites, saved progress and next action or acceptance rationale. Each saved item counts distinct evidence references, including shared sources. Calls without a direction appear separately. Expand a direction for its criterion and calls or a child task for its report and retained evidence count. Earlier directions remain visible in the timeline. Tasks without a checklist show recorded check milestones and research directions.

**Investigation** shows the same checklist states as the sidebar. Open a check to inspect its criterion, reassessment, next action or coverage. Saved directions link to their recorded checks, findings and observations. Dashed arrows show direction order. Dotted arrows point to replacement judgments. Select a card to highlight its direct links. **Focus branch** keeps both its sources and the work that follows from it. The overview groups shared observations by material. Select a citation to inspect the original observation, or use **Expand observations** to show shared and judgment-cited observations as separate cards. Select the task outcome to inspect each submitted result, its corresponding check and its original observations. Multiple results without a checklist show that item acceptance was not recorded. A shared observation remains accessible from every result that cites it. The outcome and published reports link to the directions recorded at submission and publication. Select a report to open the saved document. Older records without links stay visible.

On the home screen, choose the security preset and send directly with workspace defaults. **Configure** expands task-specific environments, sealed/unsealed mode, attempt limits, modules, authorization, background and checked tool preferences. Saving task settings does not change workspace defaults; **Set as workspace defaults** does. The configuration button changes from **Save task settings** to **Cancel task settings** after saving; cancellation restores workspace defaults. Collapse the configuration or press Escape in its form to discard unsaved edits. These actions keep the selected preset. Switch the mode menu before first send for ordinary chat. Preparation associates one task before the model runs; failures preserve the draft. Existing tasks retain their configuration. First-send settings and tool checks block only blank conversations; follow-up messages do not wait for a hidden setup editor. Expandable settings use full-row disclosure controls with persistent arrows and keyboard focus.

The compact progress entry follows project updates and reconnect snapshots as well as tool activity. Its running indicator includes active child assignments and clears when they complete, fail or are cancelled. Historical child progress reads the authorized Session identity without activating the child. The conversation shows running tools with confirmed names and the latest saved note. Select the note to inspect next steps and sources. The entry omits notes tied to retired judgments and notes from completed tasks.

An associated blank conversation shows a collapsed task-settings summary with its execution environments. Expand **Configure** to edit tool preferences; the expanded form remains scrollable from its top on narrow screens.

**Restart task** stays in the task's sticky action bar. Its confirmation and the new draft show the task’s actual execution environments separately from saved tool preferences; expand preferences to edit them. Empty tool preferences allow selection as needed. Its confirmation keeps materials and settings, shows which legacy inputs will reuse saved content, and opens the new Conversation with the objective as an unsent draft. The new Session is selected in the sidebar; sending remains an explicit action. Cancel or Escape returns focus to the entry. Failed requests keep the confirmation open with a retry action and expandable technical details. [Restart behavior](../security-analysis/README.md#use-this-package) defines retained settings and cleared context.

**Unseal / Seal again** appears in the button row below the Security workspace title and in the workbench header. The button disables while saving; failed saves retain the mode and allow retry. Hover over or focus the mode button to read the current mode and explanation. Analysis settings contain no second mode control.

**Authorization and task background** is optional. New analysis inherits workspace defaults. Task settings contain a folded context card for task-specific edits and workspace defaults; folding preserves unsaved input. The first real user text supplies an empty task objective and its automatic title, unless the operator already renamed it.

Choose **Save task context** for the current task, or **Save as workspace default** in the same card for future tasks in the displayed workspace. Defaults persist across restarts without changing existing task snapshots or resource settings. The owned-code, commissioned-test and owned-lab templates fill only empty fields and never save automatically. Enabled authorization requires its basis, scope, allowed activities and restrictions; the expiry is optional and displays the local time zone. The exact model-input preview shows UTF-8 length against the configured limit. Keep the text concise, preferably around 200–400 Chinese characters. Preview and saving make no model calls, and validation errors preserve the draft. The [domain package](../security-analysis/README.md#use-this-package) defines snapshot persistence and permission checks.

Tool cards separate installation checks from dedicated adapter status, list supported operations and show the default execution environment. The installation editor saves paths and launcher arguments; its separate AI adapter section saves or restores the environment binding without probing or starting containers. Deployment-only configuration is visible but read-only. Health reflects the selected binding and matching installation configuration, not project authorization. A stopped managed container is shown as idle because its first approved execution starts it automatically; a stopped external container asks the operator to start it, while an unavailable runtime directs the operator to Toolbox diagnostics. New mining tasks remain available for static review in every configured runtime state.

The mining form starts from the selected mining environment's configured `cwd`, but the source and optional fix reference remain editable. **Check paths and validation scope** asks the Host to resolve real paths and reports full differential, primary-only or static-only validation before task creation. A directory outside the configured root never widens that root automatically: the form can suggest the smallest common directory and requires an explicit acknowledgement before creating a static-only task or omitting an out-of-root fixed directory from builds. The Host repeats the check when admitting the task, so a changed path cannot reuse a stale browser result.

The **Analysis toolbox** offers All, Reverse engineering, Web, IoT and General tools filters for browsing; filters do not select a task's analysis route. New analysis keeps optional session tool preferences under **More options**. Unsaved edits do not prevent starting with the active settings. Applying preferences pauses submission only while checks and saving are pending; a failed check preserves the active settings and reports the reason. Existing tasks retain their session preference editor. Analysis progress shows the saved selection rationale beside recorded tool activity. The [domain package](../security-analysis/README.md#use-this-package) owns content-based method and tool selection.

**Check coverage** in Overview lists execution states, completion conditions, unresolved dependencies and explicitly linked observations. It separates inventory, implementation, failure, incompleteness and current accepted static/runtime reviews. Materials without checks and observations without check links remain visible. **Resolve blocker** opens the existing advanced check form at that record; enter a reason and reconcile it to planned without starting execution. Project changes clear the target, and a removed target reports that it is unavailable. Coverage waits when its revision differs from the visible records.

Evidence opened from Investigation, Findings or Evidence shares the source preview with paths, line numbers and code; original output remains expandable and copyable. Beside the report revision selector, **Export evidence archive** starts an authenticated ZIP download for that saved revision. The [domain package](../security-analysis/README.md#source-snapshots-and-offline-checks) defines contents, omissions, checksums and limits. The notification confirms download handoff, not successful disk storage; retain only a completed download that passes its checksums.

New analysis requires a workspace attempt limit from saved resource settings or Host `taskIntake.maxAttempts`. When it is missing, the creation page opens the workspace resource form and keeps both creation actions disabled until the settings are saved. The advanced workbench uses the same form and limit.

Select multiple files at once or add files in batches before starting; the selection lists every filename and shares one upload budget. Drag the assistant's left edge or use the focused divider's arrow keys to change its width. **Expand to full page** and **Restore split view** retain the conversation draft. The task's **Plan approvals** button opens saved validation plans directly; pending plans show a notice. Review the operation, impact and cleanup, choose **Approve this version**, then **Execute plan**. An empty list means the assistant must first save a validation plan.

Approval cards label the hypothesis, expected observation, actual execution location, impact and cleanup. Parameters, version hashes and complete execution records are expandable. Approval and execution status remain separate; a failed execution refreshes its saved result. Offline Python runs in a Linux container even when the selected environment is local. It reads imported snapshots under `/input/source`, not Host Windows paths, and cannot natively load Windows DLLs. A failed plan must be corrected for its actual runtime before another approval; approval alone does not repair missing files. Manual plan preparation remains under **Findings**.

Native Python plans display the Host platform, pinned interpreter/version, working directory and Host permission scope before approval. Choose this provider for local Windows validation; supply complete Python code. Native plans use live Host files and do not provide Docker isolation. Changing from offline to native requires a new plan and approval.

Compose `@deepseek-ai/dsh-base`, an application bundle, and `@deepseek-ai/dsh-experimental-security-profile` in a dedicated profile. For Web, append `@deepseek-ai/dsh-experimental-security-web-profile`. Launch through `dsh --profile <name>`. See [security analysis](../security-analysis/README.md).

The Toolbox's **Analysis scripts** tab lists built-in packet, MQTT and native-process observation scripts. Search names, purposes or dependencies, filter categories, and expand a script for its method, parameters, installed path, example, output and limitations. Browsing needs no project or environment and does not probe or execute tools. The associated skill supplies the Agent with the same resources; [the script library](../security-analysis/README.md#use-this-package) owns execution and output rules.

Open **Security analysis** from the left sidebar for the full-page Dashboard. The native chat sidebar omits the task list and creation controls. It shows a record only while the tab is visible and the directory confirms that the record belongs to the current conversation. Below 768px the docked tab collapses on entry so it cannot cover the chat. On first entry to a linked conversation, a wide window with room for both columns opens a read-only workspace record in an unused native sidebar. The existing conversation tab shows the record name, archive badge when applicable, workspace, linked chat count and current chat’s role. It uses only a unique link in the current directory. A failed refresh hides stale details and offers a retry. During a retry, the panel shows loading progress and disables the button until the directory responds. Keyboard focus stays in the panel unless you move it. Manual closure and saved layouts take precedence. A full-page detail opened from chat returns to the original conversation while it is still selected. Only details reached from the list show **Back to tasks**. Direct visits offer **View list**. Losing the original conversation also displays a short notice. Opening a separate project page from the overview preserves its search, filters and reading position. The Dashboard shows task counts, name/objective search and status filters. A failed refresh marks cached rows as out of date. Clear filters changes only the search and status fields and returns focus to search. Back restores the list position and keyboard focus to the original row, or to the heading when that row is gone. **New analysis** selects a workspace, stages optional files, folders, text or a Host path, then **Save and open chat** saves the task and materials and opens the native DSH composer with an unsent objective draft. Select a model, reference files and send when ready. An existing draft and its attachments remain untouched. **Start analysis** saves and sends immediately. **More options** selects the environment. A failed send retries only sending. Task details open **Investigation**, with Overview, Assets, Findings, Evidence and Reports available alongside it; evidence previews retain their search on return, and saved OSCP-style reports render with version and format selectors while remediation recommendations appear in a separate card. Task settings open on Environments, Checks or Plan approvals, depending on the selected action. **Analysis assistant** opens the native conversation in the right pane; collapsing it retains its draft, while switching tasks or leaving the panel releases its reference. Historical browsing creates no Session and changes no task binding. If no accessible coordinator Session remains, **Continue analysis** explicitly creates and associates one. Stopped tasks require explicit resumption, and restoring a removed task keeps it stopped. Refresh is available manually and after reconnects, operations and assistant turns.

**Investigation** shows the investigation as cards in four stages — materials, assessment checks, validation checks and saved conclusions — with a banner for the latest research direction. Member files, observations, validation plans, executions, reviews and child tasks fold into the card that owns them, with per-class counts on each card; the card's detail panel lists every folded record and opens each one directly. Analyst judgments remain saved conclusion cards: select one to read its cited evidence, excerpts and comparison, then follow dependencies and replacements in the graph. Current, withdrawn, superseded and stale states preserve interpretation history; when a cited direction changes, the judgment keeps its original excerpts and evidence while the graph drops the outdated direction link. Switch between the graph and **List** (grouped by stage), search across folded records — a hit keeps the owning card visible and reveals matching records as chips — filter running work or records needing attention, and focus a branch. Narrow screens initially use the list. Dense stage columns wrap across compact sub-columns, keeping every card readable. The graph uses only saved relationships: unrelated historical records remain unlinked, and missing referenced records are reported without invented nodes or connections.

Select a record to read its result, conditions and related work. Select a related observation by title to read its original saved output; failed or incomplete collection, observation method and cleanup remain visible. Identifiers, hashes and complete record metadata are folded under copyable **Technical details**. A saved review is historical; the finding's state carries the current conclusion. Validation plans link to the existing **Plan approvals** controls for reviewing impact and approving the displayed version.

-----

Browse imported files and folders in Materials. Each research direction lists recorded child questions, roles, execution states, returned summaries and the coordinator's report decisions. Expand a child task for its dispatch reason, completion criterion, evidence references, uncertainty and suggested next steps; **Open child conversation** opens its original one-shot history. Accepting a child report does not confirm a finding. Directions without saved assignments say that no child tasks are recorded; older child summaries remain in the advanced workbench history.

The Toolbox's **Devices** tab reads cached observations on opening. **Inspect devices** explicitly inspects the selected environment; failures retain previous interfaces with observation times. Serial cards show COM/PnP and available USB identifiers without authenticating Tufty or opening ports. In task materials, choose Wi-Fi or BLE and a local environment, then **Analyze capture** or **Inspect frames**. A stopped task must be resumed; a task without an accessible conversation needs **Continue analysis** first. Results enter the existing evidence and progress views. File sizes remain visible and technical details retain hashes; raw capture bytes are not rendered as text.

**Web targets** in New analysis accepts an authorized site origin, path prefix, IP/CIDR ranges and a Host or Kali/Docker environment. Existing task Assets can register the same external HTTP target without recreating the task; selecting a new environment adds it to that task. Requests run from the selected environment, while private identity configuration, login recipes and redaction remain Host-owned. Connect an analysis conversation before preparing a plan, inspect the expanded login and test requests, then use the existing approval and execution controls. Used approvals remain visible with execution results and cannot execute again.

**Request history** filters by target, method, path and status. Select a request to read its Host-paged template, response headers or text body; select two to compare their displayed status and content. Missing, redacted, omitted or truncated content prevents an equality conclusion. **Create replay draft** copies testing steps into an editable draft; it sends no request. **Link finding** records the HTTP step and its baseline, verification or supporting role and returns the claim to independent review.

The task list and Session navigation share one Host directory subscription. The list shows running, stopping, paused, interrupted, approval, attention and idle states. Retry reconnects the shared directory after a failure. Running tasks can also need approval. Idle does not mean complete. **Resume** releases a pause, **Resolve blocker** records reconciliation, **Continue analysis** opens or explicitly creates a conversation, and a fresh validation plan controls repeated HTTP requests. Evidence and findings in the activity timeline open their saved details.

<a id="understand-the-implementation"></a>
## Understand the implementation

Tool cards share the adapter operation declarations and display independent dependencies, supported routes and unavailable prerequisites. For local Ghidra, select the distribution and JDK, check the pair and adopt the verified installation. ADB can target Android environments. Packet analysis lists Python and TShark separately. Unbound tools display **Use task environment**. See [Provider design](../security-analysis/README.md#provider-design).

<details>
<summary>Implementation details</summary>

This package composes capabilities through a profile patch or input dock slot. It changes neither default profiles nor agent-loop. The browser calls the domain through generated Remote methods and uses bilingual dictionaries. Security tool cards cover APK inspection and evidence analysis alongside the other adapters. They show preparation and execution as running; result details and error status appear only after a result is logged. A successful delegation receipt says **Dispatched**; the activity view follows the child's saved execution and report decisions. No invariant companion is published because this package owns disposable composition/UI registrations; the domain owns business state.

The investigation graph is a read-only projection of the current WorkbenchView. It shares the Dashboard's existing project activity subscription with the execution timeline, and loads artifact previews only when selected. Graph navigation creates no model turn or persistent relationship. Existing domain methods continue to own approval and execution.

The root `security.resource.actions` Factory declares `security.resource.actions.item` once for both workbench occurrences. It passes project and immutable resource identity to optional contributors at material previews, evidence details and investigation details. The [research adapter](../research-security/README.md) owns its buttons; disabling it leaves the original previews intact.

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Experimental packages](../README.md)
- [Architecture](../../../docs/architecture.md)

-----

## Persistent security projects

Task lists expose inline deletion confirmation, a busy state and a collapsing exit animation, with reduced-motion support. Reversible deletion offers undo. Each row under Deleted tasks has a Restore task action that keeps the current page open and leaves the restored task paused. Permanent deletion is available there after a second confirmation click; it has no undo. Failed requests retain the task and its actions for retry. Analysis summaries and reports use Simplified Chinese while preserving code identifiers and paths.

The toolbox opens a definition directory without running probes. Search purposes or filter by tag and pack, then check individual tools or filtered results. Definition forms, JSON import previews and pack export work without selecting a project or chat. Imports require explicit conflict confirmation and never install software or execute commands. Editable local environments retain executable browsing, argument fields, version checks and restoring defaults; failed probes preserve saved pins. Applying session tool preferences checks adapters and dependencies before committing; failures preserve the draft and active settings and display the reason. Preferred adapters are used first, while auxiliary Shell work remains subject to task permissions and approval. Preferences apply on the next model request and saved selections survive Host restart. See the [collection guide](../../../docs/user/guide/security-analysis.md).

The sidebar Security analysis panel lists projects, targets, checks, findings, reviews, reports and laboratory generations without requiring a selected conversation. Advanced details in the history page offer explicit local-image reuse and new-image builds; both preserve existing laboratory image identities. The conversation workbench registers running Web targets, applies independent reviews and generates revision reports. Both project views render saved Markdown briefs and optional findings appendices directly. The [Web guide](../../../docs/user/guide/security-analysis.md#local-web-laboratory) describes the workflow and current provider limits.

The main chat keeps a compact **Tools** count badge above the composer. Click it to open **Tools & progress** in the native right sidebar; the badge updates even while the sidebar is closed. An unlinked chat shows an explicit empty state in the sidebar. It follows Session selection and project activity through separate disposable streams. Task details retain a **Tools & progress** tab for the execution timeline. Both timelines show the tools, saved conclusion and next action or blocker for each direction. Expand saved observations in the timeline or investigation details to read each quotation, the scope examined, what remains unverified and the original Session result and call identifiers. A later turn summary appears separately from the saved conclusion. When older observations differ from the current notes for a direction, expand **Observation history** in **Tools & progress** to see the saved revision and what was unverified at the time. If entries were omitted, the history shows the earliest and most recent observations. Repeated rounds update one direction; returning to reconnaissance creates a distinct direction when the question changes. Tool names and counts are references, with same-name counts combined and no execution-verification badges. Execution failures and incomplete output remain visible. Expand a direction for bounded invocation pages and evidence titles; call identifiers and parameters remain under technical details. Empty states distinguish missing saved records from conversation summaries. Reconnection restores a project-scoped baseline. The sidebar is read-only. The native composer keeps its existing stop control; pausing the entire project remains a workbench management action. Enter additions or corrections directly in the native composer; explicitly resume a paused project before continuing its analysis.


The **Continuous improvement** page lists suggestions for capabilities, workflows, scripts and methods across tasks, with search, task and progress filters. Task details expose **Improvement suggestions** and **Find improvements now**; active work queues the request. Each suggestion exposes its detail, copy, download, status and delete actions directly in the list. **View details** opens cited observations, the proposed capability and acceptance criteria. The source-task menu stays anchored to its selector, wraps long task names and scrolls within the viewport. Copy Markdown or download a ZIP containing `TASK.md`, `proposal.json` and `result.template.json`. Enter an implementation receipt or import its JSON, then explicitly confirm verification after checking the result. Imported test claims never verify a suggestion automatically. Each suggestion shows its last update time in the local time zone. Confirming deletion removes the shared suggestion and its implementation receipts from every task’s list while retaining original analysis logs; later analysis may produce similar suggestions. Ignored suggestions can be restored; new evidence for a verified suggestion is marked for review.

<a id="model-experience"></a>

Saved task outcomes show report delivery status in the Dashboard and report pane. Failed or interrupted delivery offers **Retry report generation** while retaining the saved results; successful reports remain in the existing version viewer. The compact primary **Find improvements now** action is distinct from navigation. Failure changes it to **Retry improvement analysis**; queued and running analyses disable submission. Actionable status stays beside the button, with technical details folded separately and existing suggestions retained.

## Model Experience

### Security context

#### What the model sees

Save and open chat prepares an editable draft without invoking the model. Start analysis submits the user’s objective as a native conversation message; `security_scope` belongs to the domain service. Domain tools record model-visible results in the Session.

#### Token effect

Domain tool schemas and retrieved evidence consume context according to the configured output limit. This package does not change token accounting.

#### KV Cache effect

Tool definitions and workflow guidance remain stable. Project state enters context through logged tool results.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Invocation details are paginated and require refresh to include later calls. Arbitrary script internals remain unverified; background output whose completeness was not observed stays marked incomplete. See [security analysis](../security-analysis/README.md) for external-tool and environment acceptance limits.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Maintainer working notes (non-authoritative)</summary>

None.

</details>
