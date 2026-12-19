"""Emit deterministic GCC-style SARIF for adapter integration tests."""

import json
import sys


if "--version" in sys.argv:
    print("gcc (fixture) 15.1.0")
    raise SystemExit(0)

if ("--" in sys.argv or "-fsyntax-only" in sys.argv or "-c" not in sys.argv
        or "-o" not in sys.argv or not sys.argv[-1].startswith("./")):
    print("gcc: unsafe or unsupported source argument", file=sys.stderr)
    raise SystemExit(2)

source = sys.argv[-1][2:]
results = []
exit_code = 0

if source == "uaf.c":
    results.append({
        "ruleId": "-Wanalyzer-use-after-free",
        "level": "warning",
        "message": {"text": "use of pointer after free"},
        "locations": [{
            "physicalLocation": {
                "artifactLocation": {"uri": "uaf.c", "uriBaseId": "PWD"},
                "region": {"startLine": 8, "startColumn": 3},
            },
        }],
        "codeFlows": [{
            "threadFlows": [{
                "locations": [{
                    "location": {
                        "physicalLocation": {
                            "artifactLocation": {"uri": "uaf.c", "uriBaseId": "PWD"},
                            "region": {"startLine": 7, "startColumn": 3},
                        },
                    },
                }, {
                    "location": {
                        "physicalLocation": {
                            "artifactLocation": {"uri": "file:///outside/not-captured.c"},
                            "region": {"startLine": 2, "startColumn": 1},
                        },
                    },
                }],
            }],
        }],
    })
elif source == "bounds.c":
    results.append({
        "ruleId": "-Wanalyzer-out-of-bounds",
        "level": "warning",
        "message": {"text": "buffer access is out of bounds"},
        "locations": [{
            "physicalLocation": {
                "artifactLocation": {"uri": "bounds.c", "uriBaseId": "PWD"},
                "region": {"startLine": 4, "startColumn": 10},
            },
        }],
    })
elif source == "broken.c":
    results.append({
        "ruleId": "gcc-parse-error",
        "level": "error",
        "message": {"text": "expected declaration"},
        "locations": [{
            "physicalLocation": {
                "artifactLocation": {"uri": "broken.c", "uriBaseId": "PWD"},
                "region": {"startLine": 1, "startColumn": 1},
            },
        }],
    })
    exit_code = 1
elif source == "complex.c":
    results.append({
        "ruleId": "-Wanalyzer-too-complex",
        "level": "warning",
        "message": {"text": "analysis terminated early"},
        "locations": [{
            "physicalLocation": {
                "artifactLocation": {"uri": "complex.c", "uriBaseId": "PWD"},
                "region": {"startLine": 2, "startColumn": 1},
            },
        }],
    })
elif source == "unmapped.c":
    results.append({
        "ruleId": "-Wanalyzer-use-after-free",
        "level": "warning",
        "message": {"text": "use of pointer after free outside the snapshot"},
        "locations": [{
            "physicalLocation": {
                "artifactLocation": {"uri": "file:///outside/not-captured.c"},
                "region": {"startLine": 2, "startColumn": 1},
            },
        }],
    })

document = {
    "version": "2.1.0",
    "runs": [{
        "tool": {"driver": {"name": "gcc", "rules": []}},
        "results": results,
    }],
}
json.dump(document, sys.stderr)
raise SystemExit(exit_code)
