"""Fail unless the project mining image can build, analyze, and instrument C source."""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile


timeout = float(sys.argv[1])
commands = {
    "python": ["python3", "--version"],
    "git": ["git", "--version"],
    "cmake": ["cmake", "--version"],
    "make": ["make", "--version"],
    "gcc": ["gcc", "--version"],
    "clang": ["clang", "--version"],
    "llvm-symbolizer": ["llvm-symbolizer", "--version"],
    "pkg-config": ["pkg-config", "--version"],
    "cppcheck": ["cppcheck", "--version"],
    "sh": ["sh", "-c", "echo ready"],
}
versions = {}
failures = []
for name, command in commands.items():
    if not shutil.which(command[0]):
        failures.append(name + " is missing")
        continue
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
    except (OSError, subprocess.TimeoutExpired) as error:
        failures.append(name + " version check failed: " + str(error)[:1024])
        continue
    output = (result.stdout + result.stderr).strip()
    versions[name] = output[:4096]
    if result.returncode != 0:
        failures.append(name + " version check exited " + str(result.returncode) + ": " + output[-1024:])

if not os.path.isfile("/opt/dsh-toolbox/diffcheck.py"):
    failures.append("/opt/dsh-toolbox/diffcheck.py is missing")

with tempfile.TemporaryDirectory(prefix="dsh-mining-cppcheck-") as directory:
    source = pathlib.Path(directory) / "uninit_probe.c"
    source.write_text(
        "int dsh_cppcheck_probe(void) { int value; return value; }\n"
        "int main(void) { return dsh_cppcheck_probe(); }\n"
    )
    try:
        analysis = subprocess.run(
            ["cppcheck", "--enable=warning", "--error-exitcode=2", "--template={id}:{message}", source.name],
            cwd=directory, capture_output=True, text=True, timeout=timeout,
        )
        report = analysis.stdout + analysis.stderr
        if analysis.returncode != 2 or "uninitvar" not in report:
            failures.append(
                "cppcheck analysis probe did not report uninitvar with exit 2: "
                + ("exit=" + str(analysis.returncode) + " " + report[-2048:])
            )
        else:
            versions["cppcheck.analysis"] = "passed"
    except (OSError, subprocess.TimeoutExpired) as error:
        failures.append("cppcheck analysis probe failed: " + str(error)[:2048])

with tempfile.TemporaryDirectory(prefix="dsh-mining-asan-") as directory:
    source = pathlib.Path(directory) / "asan_probe.c"
    source.write_text(
        "static int dsh_asan_probe_tail(int index) { int array[8] = {0}; return array[index]; }\n"
        "int main(int argc, char **argv) {\n"
        "  int index = argc > 1 ? argv[1][0] - '0' : 0;\n"
        "  volatile int sink = dsh_asan_probe_tail(index);\n"
        "  return sink == 0;\n"
        "}\n"
    )
    try:
        build = subprocess.run(
            ["clang", "-fsanitize=address", "-fno-omit-frame-pointer", "-g", "-O1", "-o", "asan_probe", "asan_probe.c"],
            cwd=directory, capture_output=True, text=True, timeout=timeout,
        )
        if build.returncode != 0:
            failures.append("clang address sanitizer link failed: " + (build.stdout + build.stderr)[-2048:])
        else:
            run = subprocess.run(
                ["./asan_probe", "9"], cwd=directory, capture_output=True, text=True, timeout=timeout,
                env={**os.environ, "ASAN_OPTIONS": "symbolize=1"},
            )
            report = run.stdout + run.stderr
            if "AddressSanitizer" not in report:
                failures.append("clang address sanitizer did not report the probe: " + report[-2048:])
            elif "dsh_asan_probe_tail" not in report:
                failures.append("clang address sanitizer did not symbolize the probe: " + report[-2048:])
            else:
                versions["asan.runtime"] = "passed"
                versions["asan.symbolized"] = "passed"
    except (OSError, subprocess.TimeoutExpired) as error:
        failures.append("clang address sanitizer probe failed: " + str(error)[:2048])

if failures:
    raise RuntimeError("Mining image capability test failed: " + "; ".join(failures))
versions["toolbox.diffcheck"] = "present"
print(json.dumps(versions, sort_keys=True))
