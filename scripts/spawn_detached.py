#!/usr/bin/env python3
import subprocess
import sys


def main() -> int:
    if len(sys.argv) < 4:
      raise SystemExit("usage: spawn_detached.py <cwd> <logfile> <command...>")

    cwd = sys.argv[1]
    logfile = sys.argv[2]
    command = sys.argv[3:]

    with open(logfile, "ab", buffering=0) as stream:
        process = subprocess.Popen(
            command,
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            stdout=stream,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )

    print(process.pid)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
