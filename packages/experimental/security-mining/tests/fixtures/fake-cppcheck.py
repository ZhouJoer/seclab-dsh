"""Emit a fixed cppcheck XML document for subprocess integration tests."""

import sys


if "--version" in sys.argv:
    print("Cppcheck fixture 1.0")
    raise SystemExit(0)


sys.stderr.write("""<?xml version="1.0" encoding="UTF-8"?>
<results version="2">
  <cppcheck version="fixture"/>
  <errors>
    <error id="deallocuse" severity="error" msg="Dereferencing p after release" verbose="Dereferencing p after release" cwe="416">
      <location file="/workspace/uaf.c" line="8" column="3"/>
      <location file="/workspace/uaf.c" line="7" column="3"/>
    </error>
    <error id="arrayIndexOutOfBounds" severity="error" msg="Array index is out of bounds" cwe="788">
      <location file="/workspace/bounds.c" line="4" column="10"/>
    </error>
    <error id="pointerOutOfBounds" severity="error" msg="Pointer arithmetic is out of bounds" cwe="788">
      <location file="/workspace/bounds.c" line="12" column="5"/>
    </error>
    <error id="possibleBufferAccessOutOfBounds" severity="warning" msg="Possible buffer access" cwe="398">
      <location file="bounds.c" line="9" column="3"/>
    </error>
    <error id="missingInclude" severity="information" msg="Include file not found">
      <location file="/workspace/uaf.c" line="1" column="1"/>
    </error>
    <error id="deallocuse" severity="error" msg="Selected issue outside snapshot" cwe="416">
      <location file="/outside/not-captured.c" line="3" column="1"/>
    </error>
    <error id="deallocuse" severity="error" msg="Selected issue without a location" cwe="416"/>
  </errors>
</results>
""")
