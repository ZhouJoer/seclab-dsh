"""Measure local tools and test yescrypt; inventory mode records unavailable capabilities."""
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

timeout = float(sys.argv[1])
inventory = "--inventory" in sys.argv[2:]
versions = {"python": sys.version.split()[0]}
for key, command in {"curl": ["curl", "--version"], "nuclei": ["nuclei", "-version"], "metasploit": ["msfconsole", "--version"], "john": ["john", "--list=build-info"], "git": ["git", "--version"], "cmake": ["cmake", "--version"], "make": ["make", "--version"], "gcc": ["gcc", "--version"], "clang": ["clang", "--version"], "binwalk": ["binwalk", "--help"], "unsquashfs": ["unsquashfs", "-version"], "ubi-reader": ["ubireader_extract_images", "--help"]}.items():
    versions[key + ".installed"] = "yes" if shutil.which(command[0]) else "no"
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
        versions[key] = (result.stdout + result.stderr).strip()[:4096] if result.returncode == 0 else "version query failed"
    except (OSError, subprocess.TimeoutExpired) as error:
        versions[key] = str(error)[:4096]
for key, package in {"python": "python3", "curl": "curl", "nuclei": "nuclei", "metasploit": "metasploit-framework", "john": "john", "libcrypt": "libcrypt1", "git": "git", "cmake": "cmake", "gcc": "gcc", "make": "make", "clang": "clang", "autoconf": "autoconf", "automake": "automake", "libtool": "libtool", "binwalk": "binwalk", "squashfs-tools": "squashfs-tools", "cppcheck": "cppcheck", "llvm": "llvm", "libpcap": "libpcap-dev"}.items():
    result = subprocess.run(["dpkg-query", "-W", "-f=" + chr(36) + "{Version}", package], capture_output=True, text=True, timeout=timeout)
    versions[key + ".package"] = result.stdout.strip() if result.returncode == 0 else "not installed"
versions["cppcheck.installed"] = "yes" if shutil.which("cppcheck") else "no"
try:
    result = subprocess.run(["cppcheck", "--version"], capture_output=True, text=True, timeout=timeout)
    versions["cppcheck"] = (result.stdout + result.stderr).strip()[:4096] if result.returncode == 0 else "version query failed"
except (OSError, subprocess.TimeoutExpired) as error:
    versions["cppcheck"] = str(error)[:4096]
symbolizer = shutil.which("llvm-symbolizer")
versions["llvm-symbolizer.installed"] = "yes" if symbolizer else "no"
if symbolizer:
    try:
        result = subprocess.run(["llvm-symbolizer", "--version"], capture_output=True, text=True, timeout=timeout)
        versions["llvm-symbolizer"] = (result.stdout + result.stderr).strip()[:4096] if result.returncode == 0 else "version query failed"
    except (OSError, subprocess.TimeoutExpired) as error:
        versions["llvm-symbolizer"] = str(error)[:4096]
with tempfile.TemporaryDirectory(prefix="dsh-asan-") as directory:
    root = pathlib.Path(directory)
    source = root / "asan_probe.c"
    # The index comes from argv so -O1 cannot fold the access away as undefined behavior.
    source.write_text("static int dsh_asan_probe_tail(int index) { int array[8] = {0}; return array[index]; }\n"
                      "int main(int argc, char **argv) {\n"
                      "  int index = argc > 1 ? argv[1][0] - '0' : 0;\n"
                      "  volatile int sink = dsh_asan_probe_tail(index);\n"
                      "  return sink == 0;\n"
                      "}\n")
    try:
        build = subprocess.run(["clang", "-fsanitize=address", "-fno-omit-frame-pointer", "-g", "-O1",
                                 "-o", "asan_probe", "asan_probe.c"], capture_output=True, text=True, timeout=timeout, cwd=directory)
        if build.returncode != 0:
            versions["asan.runtime"] = "link-failed"
            versions["asan.runtime.detail"] = (build.stdout + build.stderr)[-4096:]
        else:
            run = subprocess.run(["./asan_probe", "9"], capture_output=True, text=True, timeout=timeout, cwd=directory,
                                 env={**os.environ, "ASAN_OPTIONS": "symbolize=1"})
            report = run.stdout + run.stderr
            versions["asan.runtime"] = "passed" if "AddressSanitizer" in report else "failed"
            if "AddressSanitizer" not in report:
                versions["asan.runtime.detail"] = report[-4096:]
            else:
                versions["asan.symbolized"] = "passed" if "dsh_asan_probe_tail" in report else "failed"
                if versions["asan.symbolized"] == "failed":
                    versions["asan.symbolized.detail"] = report[-4096:]
    except (OSError, subprocess.TimeoutExpired) as error:
        versions["asan.runtime"] = "unavailable"
        versions["asan.runtime.detail"] = str(error)[:4096]
versions["toolbox.diffcheck"] = "present" if os.path.isfile("/opt/dsh-toolbox/diffcheck.py") else "missing"
with tempfile.TemporaryDirectory(prefix="dsh-yescrypt-") as directory:
    root = pathlib.Path(directory)
    hashes, words, pot = root / "hashes", root / "words", root / "john.pot"
    hashes.write_text("$y$j9T$abcdefghijklmnop$y5seNhgdq.Qqq./zceoBr8Hr2UFuV8WLHK.CKgC9D25\n")
    words.write_text("dsh-toolbox-fixture\n")
    try:
        result = subprocess.run(["john", "--format=crypt", "--wordlist=" + str(words), "--pot=" + str(pot), str(hashes)], cwd=directory,
            env={**os.environ, "HOME": directory, "OMP_NUM_THREADS": "1"}, capture_output=True, text=True, timeout=timeout)
        supported = result.returncode == 0 and pot.exists() and pot.read_text().strip() == hashes.read_text().strip() + ":dsh-toolbox-fixture"
        versions["john.yescrypt"] = "passed" if supported else "failed"
        if not supported:
            versions["john.yescrypt.detail"] = (result.stdout + result.stderr)[-4096:]
    except (OSError, subprocess.TimeoutExpired) as error:
        versions["john.yescrypt"] = "unavailable"
        versions["john.yescrypt.detail"] = str(error)[:4096]
if not inventory:
    failures = []
    if versions["john.yescrypt"] != "passed":
        failures.append("John yescrypt: " + versions.get("john.yescrypt.detail", ""))
    if versions.get("asan.runtime") != "passed":
        failures.append("clang address sanitizer runtime: " + str(versions.get("asan.runtime"))
                        + " " + versions.get("asan.runtime.detail", ""))
    elif versions.get("asan.symbolized") == "failed":
        failures.append("clang address sanitizer symbolization: " + versions.get("asan.symbolized.detail", ""))
    if not symbolizer:
        failures.append("llvm-symbolizer is missing")
    if versions.get("cppcheck.installed") != "yes":
        failures.append("cppcheck is missing")
    if versions.get("toolbox.diffcheck") != "present":
        failures.append("/opt/dsh-toolbox/diffcheck.py is missing")
    if failures:
        raise RuntimeError("Toolbox capability test failed: " + "; ".join(failures))
print(json.dumps(versions, sort_keys=True))
