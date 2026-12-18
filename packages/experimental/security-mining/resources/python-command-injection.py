"""Conservative intraprocedural Python command-injection source-to-sink analysis."""

from __future__ import annotations

import ast
import hashlib
import json
import os
import stat
import sys
from dataclasses import dataclass


@dataclass(frozen=True)
class Trace:
    path: tuple[dict[str, object], ...]


class SnapshotIntegrityError(Exception):
    """The files on disk no longer match the persisted mining snapshot."""


def location(path: str, node: ast.AST) -> dict[str, object]:
    return {"path": path, "line": node.lineno, "column": node.col_offset + 1}


def dotted(node: ast.AST) -> str | None:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        parent = dotted(node.value)
        return None if parent is None else f"{parent}.{node.attr}"
    return None


def explicit_source(node: ast.AST) -> bool:
    if isinstance(node, ast.Call) and dotted(node.func) in {"input", "request.get_json"}:
        return True
    if isinstance(node, ast.Subscript):
        name = dotted(node.value)
        return name in {"sys.argv", "os.environ", "request.args", "request.form", "request.json"}
    return False


def expression(path: str, node: ast.AST, taints: dict[str, Trace]) -> Trace | None:
    if explicit_source(node):
        return Trace(({**location(path, node), "fact": "external input enters the command value"},))
    if isinstance(node, ast.Name):
        return taints.get(node.id)
    if isinstance(node, ast.JoinedStr):
        traces = [expression(path, item.value, taints) for item in node.values if isinstance(item, ast.FormattedValue)]
        return combine(path, node, traces, "tainted input is interpolated into a command string")
    if isinstance(node, ast.BinOp) and isinstance(node.op, (ast.Add, ast.Mod)):
        right = (
            [expression(path, item, taints) for item in node.right.elts]
            if isinstance(node.op, ast.Mod) and isinstance(node.right, ast.Tuple)
            else [expression(path, node.right, taints)]
        )
        return combine(
            path,
            node,
            [expression(path, node.left, taints), *right],
            "tainted input is combined into a command string",
        )
    if isinstance(node, ast.Call):
        name = dotted(node.func)
        if name == "shlex.quote":
            return None
        if isinstance(node.func, ast.Attribute) and node.func.attr == "format":
            values = [expression(path, node.func.value, taints)]
            values.extend(expression(path, item, taints) for item in node.args)
            values.extend(expression(path, item.value, taints) for item in node.keywords)
            return combine(path, node, values, "tainted input is formatted into a command string")
    return None


def combine(path: str, node: ast.AST, traces: list[Trace | None], fact: str) -> Trace | None:
    for trace in traces:
        if trace is not None:
            return Trace((*trace.path, {**location(path, node), "fact": fact}))
    return None


def sink_argument(call: ast.Call) -> ast.AST | None:
    name = dotted(call.func)
    if name == "os.system" and call.args:
        return call.args[0]
    if name not in {"subprocess.run", "subprocess.Popen", "subprocess.call", "subprocess.check_call", "subprocess.check_output"}:
        return None
    shell = next((item.value for item in call.keywords if item.arg == "shell"), None)
    if not isinstance(shell, ast.Constant) or shell.value is not True or not call.args:
        return None
    return call.args[0]


def assignment_targets(node: ast.AST) -> list[str]:
    if isinstance(node, ast.Name):
        return [node.id]
    if isinstance(node, (ast.Tuple, ast.List)):
        return [name for item in node.elts for name in assignment_targets(item)]
    return []


def analyze_block(path: str, statements: list[ast.stmt]) -> list[dict[str, object]]:
    taints: dict[str, Trace] = {}
    findings: list[dict[str, object]] = []
    for statement in statements:
        if isinstance(statement, (ast.If, ast.For, ast.AsyncFor, ast.While, ast.Try, ast.With, ast.AsyncWith, ast.Match)):
            break
        if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            continue
        if isinstance(statement, ast.Assign):
            trace = expression(path, statement.value, taints)
            for target in statement.targets:
                for name in assignment_targets(target):
                    if trace is None:
                        taints.pop(name, None)
                    else:
                        taints[name] = Trace((*trace.path, {**location(path, statement), "fact": f"tainted value is assigned to {name}"}))
        elif isinstance(statement, ast.AnnAssign):
            trace = None if statement.value is None else expression(path, statement.value, taints)
            for name in assignment_targets(statement.target):
                if trace is None:
                    taints.pop(name, None)
                else:
                    taints[name] = Trace((*trace.path, {**location(path, statement), "fact": f"tainted value is assigned to {name}"}))
        elif isinstance(statement, ast.AugAssign) and isinstance(statement.target, ast.Name):
            trace = combine(
                path,
                statement,
                [taints.get(statement.target.id), expression(path, statement.value, taints)],
                f"tainted value is appended to {statement.target.id}",
            )
            if trace is not None:
                taints[statement.target.id] = trace
        call = statement.value if isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Call) else None
        if call is None:
            continue
        argument = sink_argument(call)
        if argument is None:
            continue
        trace = expression(path, argument, taints)
        if trace is None:
            continue
        sink = {**location(path, call), "fact": "tainted command reaches a shell-executing API"}
        findings.append({
            "path": path,
            "line": call.lineno,
            "entryPoint": trace.path[0],
            "dangerousOperation": location(path, call),
            "trace": [*trace.path, sink],
        })
    return findings


def read_snapshot_file(root: str, path: str, expected: dict[str, object]) -> bytes:
    absolute = os.path.join(root, *path.split("/"))
    try:
        if os.path.commonpath((root, os.path.realpath(absolute))) != root:
            raise SnapshotIntegrityError(f"snapshot file escapes content root: {path}")
        if not stat.S_ISREG(os.lstat(absolute).st_mode):
            raise SnapshotIntegrityError(f"snapshot entry is not a regular file: {path}")
        flags = os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0)
        descriptor = os.open(absolute, flags)
        with os.fdopen(descriptor, "rb") as source:
            if not stat.S_ISREG(os.fstat(source.fileno()).st_mode):
                raise SnapshotIntegrityError(f"opened snapshot entry is not a regular file: {path}")
            data = source.read()
    except OSError as error:
        raise SnapshotIntegrityError(f"snapshot file cannot be read: {path}: {type(error).__name__}") from error
    digest = hashlib.sha256(data).hexdigest()
    if len(data) != expected["bytes"] or digest != expected["sha256"]:
        raise SnapshotIntegrityError(f"snapshot file content changed: {path}")
    return data


def analyze_file(path: str, data: bytes) -> list[dict[str, object]]:
    tree = ast.parse(data.decode("utf-8"), filename=path)
    findings = analyze_block(path, tree.body)
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            findings.extend(analyze_block(path, node.body))
    return findings


def linked_directory(path: str) -> bool:
    is_junction = getattr(os.path, "isjunction", lambda _path: False)
    return os.path.islink(path) or is_junction(path)


def walk_error(error: OSError) -> None:
    raise SnapshotIntegrityError(f"snapshot directory cannot be read: {type(error).__name__}") from error


def main() -> None:
    declared_root = os.path.abspath(sys.argv[1])
    if not os.path.isdir(declared_root) or linked_directory(declared_root):
        raise SnapshotIntegrityError("snapshot content root is missing or is not a directory")
    root = os.path.realpath(declared_root)
    manifest = json.load(sys.stdin)
    expected = {item["path"]: item for item in manifest["files"]}
    if len(expected) != len(manifest["files"]):
        raise SnapshotIntegrityError("snapshot manifest contains duplicate paths")
    findings: list[dict[str, object]] = []
    skipped: list[dict[str, object]] = []
    actual: list[str] = []
    for directory, names, files in os.walk(root, followlinks=False, onerror=walk_error):
        for name in names:
            if linked_directory(os.path.join(directory, name)):
                raise SnapshotIntegrityError(f"snapshot contains a symbolic-link directory: {name}")
        names[:] = sorted(names)
        for name in sorted(files):
            absolute = os.path.join(directory, name)
            path = os.path.relpath(absolute, root).replace(os.sep, "/")
            actual.append(path)
    if set(actual) != set(expected):
        raise SnapshotIntegrityError("snapshot file set no longer matches its manifest")
    for path in sorted(actual):
        data = read_snapshot_file(root, path, expected[path])
        if not path.endswith(".py"):
            continue
        try:
            findings.extend(analyze_file(path, data))
        except (UnicodeError, SyntaxError) as error:
            skipped.append({"path": path, "reason": type(error).__name__})
    print(json.dumps({"findings": findings, "skipped": skipped}, separators=(",", ":")))


if __name__ == "__main__":
    try:
        main()
    except (SnapshotIntegrityError, KeyError, TypeError, json.JSONDecodeError) as error:
        print(f"snapshot integrity verification failed: {error}", file=sys.stderr)
        raise SystemExit(2) from error
