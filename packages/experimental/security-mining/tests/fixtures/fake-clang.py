"""Emit deterministic Clang Static Analyzer SARIF for adapter integration tests."""

import json
import sys


if "--version" in sys.argv:
    print("clang version fixture 21.1.8")
    raise SystemExit(0)

if ("--analyze" not in sys.argv or "--analyzer-output" not in sys.argv
        or "sarif" not in sys.argv or "-o" not in sys.argv
        or "-" not in sys.argv or "-Xanalyzer" not in sys.argv
        or not any(argument.startswith("-analyzer-checker=")
                   and "security.ArrayBound" in argument
                   and "unix.Malloc" in argument for argument in sys.argv)
        or not sys.argv[-1].startswith("./")):
    print("clang: unsafe or unsupported source argument", file=sys.stderr)
    raise SystemExit(2)

source = sys.argv[-1][2:]
uri = "file:///workspace/" + source
results = []
exit_code = 0


def location(line, column):
    return {
        "physicalLocation": {
            "artifactLocation": {"uri": uri},
            "region": {"startLine": line, "startColumn": column},
        },
    }


if source == "clang-uaf.c":
    results.append({
        "ruleId": "unix.Malloc",
        "level": "warning",
        "message": {"text": "Use of memory after it is freed"},
        "locations": [location(6, 3)],
        "codeFlows": [{
            "threadFlows": [{
                "locations": [
                    {"location": location(4, 16)},
                    {"location": location(5, 3)},
                    {"location": location(6, 3)},
                ],
            }],
        }],
    })
elif source == "clang-bounds.cpp":
    results.append({
        "ruleId": "security.ArrayBound",
        "level": "warning",
        "message": {"text": "Out of bound access to memory after the end of the accessed region"},
        "locations": [location(4, 10)],
    })
elif source == "clang-leak.c":
    results.append({
        "ruleId": "unix.Malloc",
        "level": "warning",
        "message": {"text": "Potential leak of memory pointed to by 'value'"},
        "locations": [location(3, 3)],
    })
elif source == "clang-broken.c":
    results.append({
        "ruleId": "clang-diagnostic-error",
        "level": "error",
        "message": {"text": "expected declaration"},
        "locations": [location(1, 1)],
    })
    exit_code = 1

document = {
    "version": "2.1.0",
    "runs": [{
        "tool": {"driver": {"name": "clang", "rules": []}},
        "results": results,
    }],
}
json.dump(document, sys.stdout)
raise SystemExit(exit_code)
