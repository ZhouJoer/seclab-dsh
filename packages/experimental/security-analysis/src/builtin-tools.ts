/** Built-in tool pack; operator imports use the same validated data format. @module */
import { parseToolPack } from './tool-definitions.ts'
import { additionalToolDefinitions, managedToolDefinition } from './builtin-tool-management.ts'
/** Default definitions without installation paths or measured status. */
export const builtinToolPack = parseToolPack({
  'version': 1,
  'id': 'builtin',
  'label': 'Built-in tools',
  'tools': [
    ...additionalToolDefinitions,
    { id: 'wasm', label: 'WebAssembly', category: 'reverse', tags: ['wasm', 'webassembly', 'reverse', 'disassemble'], invocation: 'provider',
      provider: 'tool-adapter', skills: ['security-native'],
      guide: 'Use security_wasm on an imported core module for static imports, exports, function indices, call sites and instructions.' },
    { id: 'apk', label: 'APK inventory', category: 'reverse', tags: ['android', 'reverse'], invocation: 'provider',
      provider: 'tool-adapter', skills: ['security-android'], guide: 'Use security_apk inventory with an imported APK asset.' },
    { id: 'analysis', label: 'Reverse analysis scripts', category: 'reverse', tags: ['android', 'reverse'], invocation: 'provider',
      provider: 'tool-adapter', dependencies: ['python'], skills: ['security-android', 'security-native'],
      guide: 'Use security_analysis with same-asset adapter evidenceIds and a fixed operation; Python executes packaged scripts only.' },
    {
      id: 'packet-capture', label: 'Wi-Fi / BLE capture analysis', category: 'reverse',
      description: 'Offline Wi-Fi and BLE packet observations / 离线无线数据包分析',
      tags: ['capture', 'iot', 'wifi', 'ble', 'pcapng'], invocation: 'provider', provider: 'packet-capture',
      dependencies: ['python', 'tshark'], skills: ['security-packet-analysis', 'security-iot-offline'],
      guide: 'Use security_packet_capture for imported Wi-Fi or BLE captures. The operator configures Python and TShark in the same local environment. Read the packet-capture provider guide for existing security_static queries. Live capture and external-container scripts retain their native workflows.',
    },
    {
      'id': 'python',
      'label': 'python',
      'description': 'Python interpreter and virtual environment / Python 环境',
      'category': 'runtime',
      'tags': [
        'runtime',
      ],
      'commands': [
        'python',
        'python3',
      ],
      'args': [
        '-c',
        'import json,sys,importlib.util; print(json.dumps({"version":sys.version.split()[0],"location":sys.executable,"prefix":sys.prefix,"basePrefix":sys.base_prefix,"virtualEnvironment":sys.prefix!=sys.base_prefix,"pipAvailable":importlib.util.find_spec("pip") is not None}))',
      ],
      'url': 'https://www.python.org/downloads/',
      'probe': {
        'kind': 'identity',
      },
    },
    {
      'id': 'bash',
      'label': 'bash',
      'description': 'bash',
      'category': 'runtime',
      'tags': [
        'runtime',
      ],
      'commands': [
        'bash',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://www.gnu.org/software/bash/',
    },
    {
      'id': 'pwsh',
      'label': 'pwsh',
      'description': 'pwsh',
      'category': 'runtime',
      'tags': [
        'runtime',
      ],
      'commands': [
        'pwsh',
        'powershell',
      ],
      'args': [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '$PSVersionTable.PSVersion.ToString()',
      ],
      'url': 'https://github.com/PowerShell/PowerShell',
    },
    {
      'id': 'radare2',
      'label': 'radare2',
      'description': 'Native binary disassembly, functions and cross references: ELF SO DLL PE Mach-O / 逆向 二进制 固件 反汇编 IoT 物联网',
      'category': 'reverse',
      'tags': [
        'reverse',
        'binary',
        'firmware',
        'elf',
        'so',
        'dll',
      ],
      'commands': [
        'radare2',
        'r2',
      ],
      'args': [
        '-v',
      ],
      'url': 'https://github.com/radareorg/radare2',
      'guide': 'radare2/r2 reads ELF, PE and Mach-O metadata, functions, cross-references and disassembly. Use security_radare2 for supported static queries; the adapter selects the configured installation and environment and saves evidence. Native Shell remains available for operations outside this adapter. Start with bounded metadata or a relevant function. Group related queries in one process and run only the required analysis level once; do not prepend aa/aaa to every query. Prefer native JSON commands supported by the installed version; keep sample hash, tool version, parameters, architecture, function addresses and cross-reference addresses. Preserve raw output and diagnostics separately; invalid JSON is a failed parse, not an empty result. Reuse saved observations only when input identity, parameters and coverage match. Distinguish file offsets from virtual addresses and preserve the queried range. Use scripts for orchestration or a demonstrated tool gap.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'r2ghidra',
      'label': 'r2ghidra',
      'description': 'Native binary decompilation / 逆向 二进制 固件 反编译',
      'category': 'reverse',
      'tags': [
        'reverse',
        'binary',
        'firmware',
      ],
      'args': [
        '-q',
        '-c',
        'Lcj',
        '--',
      ],
      'url': 'https://github.com/radareorg/r2ghidra',
      'dependency': 'radare2',
      'invocation': 'plugin',
      'probe': {
        'kind': 'json-plugin',
        'name': 'r2ghidra',
      },
      'guide': 'Decompiler plugin in the selected radare2 process. Use security_r2ghidra to decompile a selected function; the adapter checks the plugin in the same radare2 installation and environment. A target-free probe uses arguments -q -c Lcj --; retain the final --, otherwise radare2 may report a missing input file. Do not use -NN to decide whether the plugin is installed: it disables plugin loading. If unavailable, continue supported metadata or disassembly queries without assuming decompilation works; recheck after the installation changes. Use bounded decompilation of selected functions. Prefer pdgj when supported by the installed plugin. Keep decompiled code as text with the function address and relevant references from radare2; do not parse pseudocode into asserted semantics. Preserve diagnostics and unsupported-command failures instead of treating them as empty functions.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'r2pipe',
      'label': 'r2pipe',
      'description': 'r2pipe',
      'category': 'reverse',
      'tags': [
        'reverse',
      ],
      'url': 'https://github.com/radareorg/radare2-r2pipe',
      'dependency': 'python',
      'invocation': 'python',
      'probe': {
        'kind': 'python-module',
        'module': 'r2pipe',
        'distribution': 'r2pipe',
      },
      'guide': 'Python bindings for radare2. Run scripts using the measured interpreter and prefixArgs, and select the measured radare2 executable. Read native JSON results before extracting task-specific fields; retain addresses and query parameters. Bound analysis time and output.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'capstone',
      'label': 'Capstone',
      'description': 'Python instruction decoding / 逆向 指令 反汇编',
      'category': 'reverse',
      'tags': ['reverse', 'binary', 'firmware'],
      'url': 'https://www.capstone-engine.org/',
      'dependency': 'python',
      'invocation': 'python',
      'probe': { 'kind': 'python-module', 'module': 'capstone', 'distribution': 'capstone' },
      'guide': 'Import capstone through the measured Python interpreter and prefixArgs. Specify architecture, mode, input byte range and base address explicitly. Preserve instruction addresses and original bytes. Successful decoding alone does not establish function boundaries, reachability or runtime behavior.',
      'skills': ['security-firmware'],
    },
    {
      'id': 'pefile',
      'label': 'pefile',
      'description': 'Python PE headers, imports and exports / 逆向 PE DLL 导入 导出',
      'category': 'reverse',
      'tags': ['reverse', 'binary', 'dll'],
      'url': 'https://github.com/erocarrera/pefile',
      'dependency': 'python',
      'invocation': 'python',
      'probe': { 'kind': 'python-module', 'module': 'pefile', 'distribution': 'pefile' },
      'guide': 'Import pefile through the measured Python interpreter and prefixArgs. Preserve the sample hash, selected headers or tables, and parser diagnostics. Distinguish RVA, virtual address and file offset. Imports and exports identify investigation leads; they do not establish that a function is reached or an authorization check is enforced.',
      'skills': ['security-firmware'],
    },
    {
      'id': 'unicorn',
      'label': 'unicorn',
      'description': 'CPU emulation for binary and firmware analysis / 逆向 二进制 固件 仿真 模拟执行',
      'category': 'reverse',
      'tags': [
        'reverse',
        'binary',
        'firmware',
        'emulation',
      ],
      'url': 'https://www.unicorn-engine.org/docs/',
      'dependency': 'python',
      'invocation': 'python',
      'probe': {
        'kind': 'python-module',
        'module': 'unicorn',
        'distribution': 'unicorn',
      },
      'guide': 'CPU emulation through the measured Python interpreter and prefixArgs. Set explicit memory, registers, instruction limits and timeouts. Unicorn does not supply Android or operating-system services. Task scripts should emit parseable observations for the current question, including relevant instruction addresses, inputs, register or memory changes and the stop reason. Record modeled assumptions separately, including stubs and missing services. A limit, unmapped-memory fault or unsupported instruction leaves the affected behavior unresolved.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'frida',
      'label': 'frida',
      'description': 'frida',
      'category': 'reverse',
      'tags': [
        'reverse',
      ],
      'url': 'https://frida.re/docs/installation/',
      'dependency': 'python',
      'invocation': 'python',
      'provider': 'frida',
      'probe': {
        'kind': 'python-module',
        'module': 'frida',
        'distribution': 'frida',
      },
      'guide': 'Python bindings for Frida; module availability does not prove target access. Load the dedicated provider input guide for approved instrumentation and preserve role and execution permissions. Reuse provider identity, messages, incomplete and cleanup fields and existing event payloads. Preserve module/function addresses, event order and observation window; empty or limited events do not establish that a function is never called.',
      'skills': [
        'security-dynamic',
        'security-firmware',
      ],
    },
    {
      'id': 'jadx',
      'label': 'jadx',
      'description': 'Android DEX APK Java decompilation / 安卓 反编译',
      'category': 'reverse',
      'tags': [
        'reverse',
        'android',
        'apk',
        'dex',
      ],
      'commands': [
        'jadx',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://github.com/skylot/jadx',
      'provider': 'android',
      'guide': 'Decompile Android DEX/APK bytecode. Reuse the android provider files, diagnostics and incomplete fields. Keep source paths and line locations when selecting code; preserve decompiler diagnostics and distinguish generated source from verified behavior. JADX does not disassemble native .so instructions; discover native binary tools for that task.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'adb',
      'label': 'adb',
      'description': 'adb',
      'category': 'device',
      'tags': [
        'device',
      ],
      'commands': [
        'adb',
      ],
      'args': [
        'version',
      ],
      'url': 'https://developer.android.com/tools/releases/platform-tools',
      'provider': 'android',
      'guide': 'Use the selected device and existing android provider operations. Retain command diagnostics, device and package identity with observations. Extract only stable fields needed by the current question from adb text; preserve complex dumpsys and unfamiliar version-specific output as original text. A JSON process envelope containing stdout does not make its contents structured device facts.',
    },
    {
      'id': 'fastboot',
      'label': 'fastboot',
      'description': 'fastboot',
      'category': 'device',
      'tags': [
        'device',
      ],
      'commands': [
        'fastboot',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://developer.android.com/tools/releases/platform-tools',
    },
    {
      'id': 'docker',
      'label': 'docker',
      'description': 'docker',
      'category': 'utility',
      'tags': [
        'utility',
      ],
      'commands': [
        'docker',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://docs.docker.com/get-docker/',
    },
    {
      'id': 'whois',
      'label': 'whois',
      'description': 'Domain registration lookup / 域名 注册 信息',
      'category': 'utility',
      'tags': [
        'utility',
      ],
      'commands': [
        'whois',
      ],
      'args': [
        '-V',
      ],
      'url': 'https://github.com/rfc1036/whois',
      'guide': 'Passive registration data for authorized scope: registrar, dates, nameservers, status and network ownership. Output stays text; record the query, server and response together, and treat missing or privacy-redacted fields as unknown rather than absent. Do not bulk-query registrars; this is a single-lookup step feeding the discovery inventory.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'socat',
      'label': 'socat',
      'description': 'Bidirectional data relay for authorized tunnels and tests / 端口 转发 中继',
      'category': 'utility',
      'tags': [
        'utility',
      ],
      'commands': [
        'socat',
      ],
      'args': [
        '-V',
      ],
      'url': 'http://www.dest-unreach.org/socat/',
      'guide': 'Single-purpose relays (listen-connect, port forward, protocol shim) only for endpoints inside the authorized scope and under an approved plan. State address type, bind, fork and timeout options explicitly; keep one relay purpose per process and record the exact argv with its justification. Long-running relays run as jobs so their lifecycle is observable; a relay is infrastructure, not evidence — capture observations at the endpoints.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'curl',
      'label': 'curl',
      'description': 'HTTP requests and responses for registered Web targets / 网站 HTTP 请求 响应',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'curl',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://curl.se/download.html',
      'provider': 'web',
      'guide': 'Keep HTTP status, response headers, body and execution diagnostics separate. Read existing structured provider data, including JSON inside stdout when present. For native curl, check installed support for --write-out %{json}, save the body with --output and headers with --dump-header in separate task outputs files, and retain stderr and exit status. Parse a body only according to its actual format; preserve its original bytes and file reference. A transport failure, partial body, redirect or application error must not become a successful security check merely because a status or body was returned.',
      'skills': [
        'security-web',
        'security-kali',
      ],
    },
    {
      'id': 'nmap',
      'label': 'nmap',
      'description': 'Network service discovery for Web and IoT targets / 网络 端口 服务 物联网',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'nmap',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://nmap.org/download.html',
      'guide': 'Prefer native XML output with -oX, as recommended by Nmap, over human-readable or deprecated grepable output. Read only relevant hosts, ports, services and script results, retaining their target and port/protocol locations. Save the original XML with execution status and diagnostics; inspect run completion and scan coverage before interpreting records. Script output may remain text. Empty, filtered, partial or failed scans do not establish absence of risk. Select targets and probes within existing task authority.',
      'skills': [
        'security-web',
        'security-kali',
      ],
    },
    {
      'id': 'ffuf',
      'label': 'ffuf',
      'description': 'Web fuzzing and directory brute-force / 目录 爆破 网站',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'ffuf',
      ],
      'args': [
        '-V',
      ],
      'url': 'https://github.com/ffuf/ffuf',
      'guide': 'Fuzz URL paths, parameters, headers or bodies with an explicit wordlist, match codes (-mc) and size or word filters chosen for the target. Save native JSON output (-o with -of json) including the filter settings, and read matched URL, status, length and position from the saved file. Use -recursion and depth limits deliberately. Auto-calibration helps reject wildcard responses; a filtered or empty result documents coverage, not safety. Keep request rate within the engagement limits; write one output file per run.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'gobuster',
      'label': 'gobuster',
      'description': 'Directory, DNS and vhost brute-force / 目录 子域名 爆破',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'gobuster',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://github.com/OJ/gobuster',
      'guide': 'Run one mode per invocation (dir, dns, vhost) with an explicit wordlist and result output file (-o); output is a plain list, so retain the command, status codes and wildcard checks alongside it. Confirm wildcard responses before trusting discoveries. Prefer ffuf or feroxbuster when JSON output or recursion is required; use gobuster for quick bounded sweeps within engagement rate limits.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'feroxbuster',
      'label': 'feroxbuster',
      'description': 'Recursive directory enumeration / 目录 递归 枚举',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'feroxbuster',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://github.com/epi052/feroxbuster',
      'guide': 'Recursive content discovery with --depth, --extensions and scan limits set explicitly per task; save --json output with one record per discovery. Bound threads and rate to the engagement limits. Review filtered wildcard and size-collapsed results before concluding coverage; the saved JSON plus the exact filter flags are the evidence.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'nikto',
      'label': 'nikto',
      'description': 'Web server vulnerability scanning / 网站 服务器 扫描',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'nikto',
      ],
      'args': [
        '-Version',
      ],
      'url': 'https://cirt.net/Nikto2',
      'guide': 'Scan with -Format json -o to a fresh output file plus -Tuning selections for the task; interactive prompts are avoided with -nointeractive where supported. Read findings with their OSVDB references and target URL together; verify each reported item manually or with a second tool before treating it as a finding — nikto output is noisy and fingerprints easily. A zero-finding run needs a reachability check before acceptance.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'whatweb',
      'label': 'whatweb',
      'description': 'Web technology fingerprinting / 网站 指纹 识别',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'whatweb',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://github.com/urbanadventurer/WhatWeb',
      'guide': 'Fingerprint technologies with an explicit aggression level (higher levels send more probes; default unless authorized otherwise) and save results with --log-json. Read plugin names with their certainty strings; a probable match is a lead for version-specific checks, not an identified version. Batch input lists keep one JSON record per host for inventories.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'wpscan',
      'label': 'wpscan',
      'description': 'WordPress security scanning / WordPress 扫描',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'wpscan',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://wpscan.com/',
      'guide': 'Enumerate WordPress version, theme, plugins and users with -f json output saved per run; plugin and theme enumeration with vulnerability lookups needs the API token configured by the operator. Version matches drive CVE research rather than conclusions; brute-force options are separate authorized actions under the lockout policy. Record the WordPress version with each finding, since plugin CVEs are version-conditional.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'sqlmap',
      'label': 'sqlmap',
      'description': 'SQL injection detection and validation / SQL 注入 检测',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'sqlmap',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://sqlmap.org/',
      'guide': 'Test a specific candidate parameter from a saved representative request file (-r) or explicit URL with --batch; keep one --output-dir per run and cite the saved session log as evidence. Escalate --level and --risk before accepting a negative result. Extract only the minimum data that proves the vulnerability — version banner or a single controlled value — and never pull table contents, credentials or dumps beyond the authorized proof. OS-shell, file-write and takeover options are exploitation actions requiring separate approval. Note tamper scripts and proxy routing used, so results stay reproducible.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'tshark',
      'skills': ['security-packet-analysis', 'security-mqtt', 'security-iot-offline'],
      'label': 'tshark',
      'description': 'PCAP/PCAPNG packet analysis: MQTT, Wi-Fi, BLE/Bluetooth, USBPcap extcap / 物联网 抓包 流量 无线 蓝牙 网络',
      'category': 'utility',
      'tags': [
        'utility',
        'capture',
        'usb',
        'network',
        'iot',
        'mqtt',
        'pcap',
        'pcapng',
        'wifi',
        'wi-fi',
        'ble',
        'bluetooth',
      ],
      'commands': [
        'tshark',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://www.wireshark.org/download.html',
      'guide': 'For offline packet, MQTT and wireless analysis, load the existing analysis skills and reuse their scripts before writing a parser. Read records together with warnings, incomplete, parameters and input identity. Keep frame numbers, timestamps, stream identifiers and MQTT pduIndex when filtering or correlating results. Select fields and capture ranges for the question; missing, encrypted or undecoded traffic remains unknown.\n\nTool inventory availability confirms only the reported probe. Diagnose installed executable, backend/driver, interface visibility and resource-open permission separately. Report the exact failing command, exit status and OS error. An empty interface list or a non-administrator identity alone does not prove a missing driver or denied device access. Keep unmeasured stages unknown; recheck when the execution context changes.\n\nFor Windows USB capture, run tshark -D and tshark -G folders in the same execution context as the capture. Look for USBPcapCMD.exe in the reported extcap directories, including the Wireshark installation, and query it with --extcap-interfaces. Check the USBPcap driver with Get-Service USBPcap or Win32_SystemDriver; Win32_Service and PnP listings are not conclusive driver checks. Use the exact enumerated interface. Windows error 123 indicates an invalid name; check the invocation and capture backend. Error 5 indicates access denied for that operation. Interface discovery does not establish capture permission. Only an authorized, bounded device-open or capture attempt establishes access. On permission denial, request operator assistance for the capture process; do not recommend reinstalling an existing driver or bypass permissions.',
    },
    {
      'id': 'john',
      'label': 'john',
      'description': 'Offline password auditing / 口令 破解 离线',
      'category': 'utility',
      'tags': [
        'utility',
      ],
      'commands': [
        'john',
      ],
      'args': [
        '--list=build-info',
      ],
      'url': 'https://www.openwall.com/john/',
      'guide': 'Installation and version inventory only in this release; an authorized offline audit provider with immutable inputs, resource limits and cleanup remains roadmap work. The fixed yescrypt verification vector may run as an installation check through the operator-configured workflow. Do not run audit campaigns against imported credential material until that provider exists.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'hashcat',
      'label': 'hashcat',
      'description': 'GPU/CPU offline hash cracking / 哈希 破解 显卡',
      'category': 'utility',
      'tags': [
        'utility',
      ],
      'commands': [
        'hashcat',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://hashcat.net/hashcat/',
      'guide': 'Offline cracking of authorized hash material only, inside the selected environment and the agreed time budget. Confirm hardware with -I before planning GPU work; CPU fallback switches to john where supported. Fix the mode (-m) from verified hash identification, choose attack mode by hash economics (dictionary with rules, policy-matched mask, hybrid), and check --show against the potfile before repeating work. Save command lines, wordlists, rules, runtime and cracked results per run; stop at the budget or when policy makes remaining candidates impossible.',
      'skills': [
        'security-kali',
      ],
    },
    {
      'id': 'nuclei',
      'label': 'nuclei',
      'description': 'Web template scanning / 网站 Web',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'nuclei',
      ],
      'args': [
        '-version',
      ],
      'url': 'https://github.com/projectdiscovery/nuclei',
      'guide': 'Prefer native JSONL output using the installed version support for -jsonl and -o. Read complete records with template ID, matched target/location and matcher or extracted observations; preserve the original JSONL. Keep execution status, template selection, coverage and diagnostics alongside matches. Malformed or truncated lines leave results incomplete. No matches, template errors or an interrupted run do not establish that a target is safe; a match still needs contextual verification under security-web.',
      'skills': [
        'security-web',
        'security-kali',
      ],
    },
    {
      'id': 'metasploit',
      'label': 'metasploit',
      'description': 'Security validation modules / 安全 验证',
      'category': 'web',
      'tags': [
        'web',
      ],
      'commands': [
        'msfconsole',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://docs.metasploit.com/',
      'guide': `Use the selected configured environment; a Kali image or a previous invocation does not identify the current container, network or module options. Query security_environment with environmentId and toolId metasploit. Reuse a current successful probe for that same environment and installation; recheck after environment or version changes. Probe msfconsole directly, not apt metadata. A failed package inventory does not establish that Metasploit is missing.

Use the returned command and complete prefixArgs, then append the installed version's non-interactive options and -r with the actual runtime rc path. Docker prefixArgs already include the context, exec, workdir, container and executable; never wrap them in another docker exec. Check the selected module's available options and required settings in that same installation. Bind target addresses, ports and TARGETURI from the current task, not from an old container IP. Preserve justified non-default settings with their applicability: CommonsCollections6 replacing CommonsCollections2 for an observed Shiro dependency combination, or a changed Struts2 TARGETURI, is a case-specific observation, not a universal default. An unavailable module, incompatible option or missing target binding blocks that run; do not silently reuse old values.

Read analysisDirectory from security_capabilities. Save a JSON recipe and parameterized rc template under scripts/, and each run's rendered rc, stdout, stderr, result JSON and artifacts under a new outputs/ subdirectory. Fill template placeholders explicitly before execution; retain the exact executed rc bytes. For local execution, use its absolute Host path. For Docker, choose a fresh run directory under the reported container workdir and explicitly copy the rendered rc there using the configured Docker executable and the same context prefix with cp. The Metasploit exec prefix is not a Docker cp prefix. External containers do not mount analysisDirectory. Use the container rc path with -r, copy relevant artifacts back through the same context, and record both Host and container paths. Bound execution and output through the existing native shell; preserve unknown remote completion after cancellation. Do not start, replace or stop an external container to make a recipe work. Native resource scripts are documented at https://docs.rapid7.com/metasploit/resource-scripts.

Use this JSON template as a task file, not an executable API. Null means unmeasured or unbound; replace example entries with actual records. recipe holds reusable intent; binding and result describe one run. targetOptions contains only options supported by the selected module. File paths in recipe and result.files are relative to analysisDirectory; binding paths are absolute in their respective environments. Record SHA-256 from actual file bytes, not model estimates, and exclude the result manifest itself from its file list.

\`\`\`json
{
  "recipe": {
    "toolId": "metasploit",
    "module": null,
    "applicability": [],
    "options": [{ "name": null, "value": null, "reason": null }],
    "rcTemplate": null,
    "expectedSignals": [],
    "negativeControl": { "procedure": null, "expectedSignals": [] }
  },
  "binding": {
    "environmentId": null,
    "version": null,
    "command": null,
    "prefixArgs": [],
    "containerId": null,
    "workdir": null,
    "targetOptions": {},
    "hostRcPath": null,
    "runtimeRcPath": null
  },
  "result": {
    "command": null,
    "args": [],
    "exitCode": null,
    "timedOut": null,
    "cancelled": null,
    "truncated": null,
    "observations": [],
    "negativeControl": { "status": "not-run", "observation": null, "reason": null },
    "files": [{ "path": null, "sha256": null }],
    "evidenceIds": []
  }
}
\`\`\`

On reuse, verify saved file hashes, reread the recipe's applicability, bind the current environment and target, and render a new rc without overwriting previous runs. Saved command and args are historical evidence, not the next launcher. Record expected and actual signals separately; an exit code or console match does not confirm a vulnerability. Record whether the negative control ran and what it showed; leave unperformed controls as not-run with a reason. Do not reconstruct missing rc contents, hashes or successful observations from a summary. Cite committed native tool records with findings or task results; security_capture_analysis is optional for an intermediate evidence export. When authorized and within importRoots, archive the recipe and run files with security_command action import-source; otherwise retain local files and state that they are not archived. Checkpoints reference saved paths and evidence IDs rather than replacing the files. Existing task scope and execution permissions still apply.`,
      'skills': [
        'security-web',
        'security-kali',
      ],
    },
    {
      'id': 'file',
      'label': 'file',
      'description': 'file',
      'category': 'utility',
      'tags': [
        'utility',
      ],
      'commands': [
        'file',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://www.darwinsys.com/file/',
      'guide': 'Keep the input path and original identification text. Treat format and architecture labels as tool observations to verify when needed; do not build a generic parser for descriptive output.',
    },
    {
      'id': 'strings',
      'label': 'strings',
      'description': 'Binary text extraction / 字符串',
      'category': 'reverse',
      'tags': [
        'reverse',
        'binary',
        'firmware',
      ],
      'commands': [
        'strings',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://www.gnu.org/software/binutils/',
      'guide': 'Invoke the measured native command and prefixArgs for bounded output relevant to the current question. Preserve strings as text with input path, byte offsets and encoding assumptions; use the installed offset option. A string alone does not establish reachability or a vulnerability. Extract task-specific fields only when needed and retain the original text.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'readelf',
      'label': 'readelf',
      'description': 'ELF metadata / SO 固件',
      'category': 'reverse',
      'tags': [
        'reverse',
        'binary',
        'firmware',
      ],
      'commands': [
        'readelf',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://www.gnu.org/software/binutils/',
      'guide': 'Invoke the measured native command and prefixArgs for bounded output relevant to the current question. Select relevant ELF headers, sections, symbols or relocations. Preserve original text with input path, section/symbol names, offsets and addresses; distinguish file offsets from virtual addresses. Extract only fields needed for the question rather than implementing a general text parser.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'objdump',
      'label': 'objdump',
      'description': 'Binary disassembly / 反汇编',
      'category': 'reverse',
      'tags': [
        'reverse',
        'binary',
        'firmware',
      ],
      'commands': [
        'objdump',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://www.gnu.org/software/binutils/',
      'guide': 'Invoke the measured native command and prefixArgs for bounded output relevant to the current question. Select relevant sections, functions or address ranges. Preserve original disassembly text with input path, architecture, section and instruction addresses; retain source lines when available. Use a small extraction script only for fields the current question needs.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'nm',
      'label': 'nm',
      'description': 'nm',
      'category': 'reverse',
      'tags': [
        'reverse',
      ],
      'commands': [
        'nm',
      ],
      'args': [
        '--version',
      ],
      'url': 'https://www.gnu.org/software/binutils/',
      'guide': 'Invoke the measured native command and prefixArgs for bounded output relevant to the current question. Keep symbol names, types and addresses with their input file and original text. Missing or stripped symbols are an analysis limitation, not proof that behavior is absent. Extract task-specific fields only when needed.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'binwalk',
      'label': 'binwalk',
      'description': 'Firmware signature scan and extraction / 固件 签名 扫描 提取',
      'category': 'reverse',
      'tags': [
        'reverse',
        'binary',
        'firmware',
      ],
      'commands': [
        'binwalk',
      ],
      'args': [
        '--help',
      ],
      'url': 'https://github.com/ReFirmLabs/binwalk',
      'guide': 'Invoke the measured native command and prefixArgs for bounded output relevant to the current question. Signature matches locate candidate containers, filesystems and compressed sections with their file offsets; preserve offsets and match text. Extraction writes derived outputs beside the input in the permitted environment; record the output root and treat every carved file as untrusted derived data. A signature hit does not establish a valid or complete image, and an unmatched or failed extraction is format uncertainty, not proof of encryption or absence. Reuse an existing extraction whose identity matches before extracting again.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'ubi-reader',
      'label': 'ubi_reader',
      'description': 'UBI and UBIFS image extraction / UBI 镜像 提取',
      'category': 'reverse',
      'tags': [
        'reverse',
        'binary',
        'firmware',
      ],
      'commands': [
        'ubireader_extract_images',
        'ubireader_extract_files',
      ],
      'args': [
        '--help',
      ],
      'url': 'https://github.com/onekey-sec/ubi_reader',
      'guide': 'Invoke the measured native command and prefixArgs for bounded output relevant to the current question. State the input image, the physical erase-block size when specified, and the output directory; extraction produces derived images or files, never original evidence. Raw NAND dumps need out-of-band data removed and the correct block size before results are meaningful; parser errors are format uncertainty, not proof of absence. Record which volume or file each conclusion came from.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'unsquashfs',
      'label': 'unsquashfs',
      'description': 'SquashFS filesystem extraction / Squashfs 文件系统 提取',
      'category': 'reverse',
      'tags': [
        'reverse',
        'binary',
        'firmware',
      ],
      'commands': [
        'unsquashfs',
      ],
      'args': [
        '-version',
      ],
      'url': 'https://github.com/plougher/squashfs-tools',
      'guide': 'Invoke the measured native command and prefixArgs for bounded output relevant to the current question. Extract into a fresh output directory, record the input image and listing summary, and treat extracted files as untrusted derived data. Keep the original image untouched; a failed or partial extraction is format uncertainty, not proof of absence. Prefer the smallest listing or single-file extraction that answers the question.',
      'skills': [
        'security-firmware',
      ],
    },
    {
      'id': 'git',
      'label': 'git',
      'description': 'Repository history inspection for imported checkouts / 漏洞挖掘 补丁 提交 历史',
      'category': 'utility',
      'tags': ['mining', 'vcs'],
      'commands': ['git'],
      'args': ['--version'],
      'url': 'https://git-scm.com/',
      'provider': 'mining',
      'guide': 'Use read-only history inspection (log, show, diff, blame) on imported checkouts to locate security-relevant changes. A later security fix in the history is a lead for rediscovery, not evidence that the imported snapshot is vulnerable. Record commit identifiers, changed files and the exact diff hunks cited. Never fetch, push, checkout, or execute repository hooks.',
      'skills': ['security-cve-mining'],
    },
    {
      'id': 'cmake',
      'label': 'cmake',
      'description': 'Cross-platform build configuration / 漏洞挖掘 编译 构建',
      'category': 'utility',
      'tags': ['mining', 'build'],
      'commands': ['cmake'],
      'args': ['--version'],
      'url': 'https://cmake.org/',
      'provider': 'mining',
      'guide': 'Configure analysis builds through the mining provider steps with {sourceDir} and {buildRoot} tokens. Pass the flags the task\'s validation strategy selects through -DCMAKE_C_FLAGS and -DCMAKE_CXX_FLAGS with matching -DCMAKE_EXE_LINKER_FLAGS; the C/C++ stack note of the mining method carries the usual recipes. Keep one buildTag per source variant so compared variants stay separated.',
      'skills': ['security-cve-mining'],
    },
    {
      'id': 'make',
      'label': 'make',
      'description': 'Build executor for configured trees / 漏洞挖掘 编译 构建',
      'category': 'utility',
      'tags': ['mining', 'build'],
      'commands': ['make'],
      'args': ['--version'],
      'url': 'https://www.gnu.org/software/make/',
      'provider': 'mining',
      'guide': 'Run through mining provider build steps, for example make -C {buildRoot} -j2. Retain exit status and compiler diagnostics; a failed build is an incomplete observation, not an absent capability. Autotools projects run configure through sh because imported sources are read-only.',
      'skills': ['security-cve-mining'],
    },
    {
      'id': 'gcc',
      'label': 'gcc',
      'description': 'C/C++ compiler for reproducer programs / 漏洞挖掘 编译 复现',
      'category': 'utility',
      'tags': ['mining', 'build', 'compiler'],
      'commands': ['gcc'],
      'args': ['--version'],
      'url': 'https://gcc.gnu.org/',
      'provider': 'mining',
      'guide': 'Compile proof-of-concept drivers inside mining build steps with the flags the validation strategy selects and outputs under {buildRoot}. Keep the complete compile diagnostics as evidence; missing headers or libraries are environment facts, not target conclusions.',
      'skills': ['security-cve-mining'],
    },
    {
      'id': 'clang',
      'label': 'clang',
      'description': 'C/C++ compiler with runtime-check toolchain / 漏洞挖掘 编译 sanitizer',
      'category': 'utility',
      'tags': ['mining', 'build', 'compiler'],
      'commands': ['clang'],
      'args': ['--version'],
      'url': 'https://clang.llvm.org/',
      'provider': 'mining',
      'guide': 'Compile proof-of-concept drivers and target trees with the runtime checks the validation strategy selects, such as -fsanitize=address or the undefined-behavior variants, keeping each source variant in its own buildTag directory. Runtime-check reports belong to the recorded evidence, including allocation stacks and crash summaries.',
      'skills': ['security-cve-mining'],
    },
    {
      'id': 'sh',
      'label': 'sh',
      'description': 'POSIX shell for configure scripts and composed build steps / 漏洞挖掘 构建 autotools',
      'category': 'utility',
      'tags': ['mining', 'build'],
      'commands': ['sh'],
      'args': ['-c', 'echo ready'],
      'url': 'https://en.wikipedia.org/wiki/Unix_shell',
      'provider': 'mining',
      'guide': 'Run autotools configure and other shell-driven build steps on read-only imported sources, for example sh {sourceDir}/configure --prefix={buildRoot}. The source tree stays read-only; configure outputs and intermediate files belong under {buildRoot}. Keep exit status and diagnostics as evidence.',
      'skills': ['security-cve-mining'],
    },
    {
      'id': 'pkg-config',
      'label': 'pkg-config',
      'description': 'Library compile and link flag lookup / 漏洞挖掘 编译 依赖',
      'category': 'utility',
      'tags': ['mining', 'build'],
      'commands': ['pkg-config'],
      'args': ['--version'],
      'url': 'https://www.freedesktop.org/wiki/Software/pkg-config/',
      'provider': 'mining',
      'guide': 'Resolve dependency compile and link flags inside mining build steps. A missing package is an environment limitation to record; do not silently drop the flags.',
      'skills': ['security-cve-mining'],
    },
    {
      'id': 'cppcheck',
      'label': 'cppcheck',
      'description': 'Static analyzer for C/C++ source / 漏洞挖掘 静态分析',
      'category': 'utility',
      'tags': ['mining', 'static'],
      'commands': ['cppcheck'],
      'args': ['--version'],
      'url': 'https://cppcheck.sourceforge.io/',
      'provider': 'mining',
      'guide': 'Submit Cppcheck as its own one-step mining build plan, for example tool cppcheck with literal argv ["--enable=warning,portability", "--inline-suppr", "{sourceDir}/src"]. Exclude paths with one literal -iPATH argument; Cppcheck does not support --exclude. Do not combine the analyzer with compilation or later steps: its stdout and stderr must be the execution\'s primary report. Read that report and record its evidence ID in the same turn. A report dominated by preprocessor or configuration errors (for example #error lines from missing platform defines) is a failed run, not evidence of no warnings: generate the project configuration or compile_commands.json in a separate setup plan, then rerun Cppcheck in another independent one-step plan before triaging. The setup plan does not consume another analyzer attempt. Triage each warning by reading the cited function with its callers; an unsuppressed warning is a lead, not a finding. Record excluded warnings with reasons.',
      'skills': ['security-cve-mining'],
    },
  ].map(managedToolDefinition),
  'collections': [
    {
      'id': 'reverse',
      'label': 'Reverse engineering / 逆向分析',
      'toolIds': ['radare2', 'r2ghidra', 'r2pipe', 'capstone', 'pefile', 'ghidra-headless', 'gdb', 'rizin', 'unicorn', 'frida', 'jadx', 'readelf', 'objdump', 'nm', 'strings', 'wasm'],
    },
    {
      'id': 'mining',
      'label': 'Vulnerability mining / 漏洞挖掘',
      'toolIds': ['git', 'cmake', 'make', 'gcc', 'clang', 'pkg-config', 'sh', 'python', 'cppcheck'],
    },
    {
      'id': 'iot',
      'label': 'IoT / 物联网',
      'toolIds': ['tshark', 'packet-capture', 'radare2', 'r2ghidra', 'readelf', 'objdump', 'strings', 'unicorn', 'nmap', 'binwalk', 'ubi-reader', 'unsquashfs'],
    },
    {
      'id': 'firmware',
      'label': 'Firmware and native binaries',
      'toolIds': [
        'binwalk',
        'ubi-reader',
        'unsquashfs',
        'radare2',
        'r2ghidra',
        'readelf',
        'objdump',
        'strings',
        'unicorn',
      ],
    },
    {
      'id': 'web',
      'label': 'Web analysis',
      'toolIds': [
        'curl',
        'nmap',
        'nuclei',
        'metasploit',
      ],
    },
    {
      'id': 'pentest',
      'label': 'Penetration testing / 渗透测试',
      'toolIds': [
        'nmap',
        'whois',
        'whatweb',
        'ffuf',
        'gobuster',
        'feroxbuster',
        'nikto',
        'wpscan',
        'sqlmap',
        'nuclei',
        'metasploit',
        'curl',
        'john',
        'hashcat',
        'socat',
      ],
    },
    {
      'id': 'android',
      'label': 'Android',
      'toolIds': [
        'jadx',
        'adb',
        'frida',
        'radare2',
      ],
    },
    {
      'id': 'capture',
      'label': 'Packet capture',
      'toolIds': [
        'tshark',
        'packet-capture',
      ],
    },
  ],
})
