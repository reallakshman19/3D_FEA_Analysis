"""Extract only authenticated input geometry from a pinned solver FRD artifact.

Never consume displacement/stress/result records. The source FRD geometry block
is a solver-generated input expansion; the candidate solves its own stiffness.
"""
import argparse
import hashlib
from pathlib import Path

# Digests of raw 2C/3C geometry blocks, pinned 2.21 source artifact run 52472523778.
GEOMETRY = {
    "trunnion-example": "057dfa29abb21934b9f62f5cc8744bf2717cc1c06817c8f98fe9b28426b545cf",
    "shoe": "d3176979de56b1ee226adc8d329270f542fcff71e2ac01ffb0e5928e162f19d3",
}

def extract(path: Path) -> bytes:
    result = bytearray()
    state = 0
    with path.open("rb") as file:
        for line in file:
            if state == 0:
                if not line.startswith(b"    2C"):
                    continue
                state = 1
            elif state == 1:
                if line.startswith(b"    3C"):
                    state = 2
                elif not line.startswith((b" -1", b" -3")):
                    raise ValueError("Unexpected geometry node record")
            elif not line.startswith((b" -1", b" -2", b" -3")):
                raise ValueError("Unexpected geometry element record")
            result.extend(line)
            if state == 2 and line.startswith(b" -3"):
                return bytes(result)
    raise ValueError("No complete expanded geometry record")

def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--source", required=True, type=Path)
    args = p.parse_args()
    for name, expected in GEOMETRY.items():
        path = args.source / "cases" / name
        geometry = extract(path / "model.frd")
        actual = hashlib.sha256(geometry).hexdigest()
        if actual != expected:
            raise ValueError(f"{name}: wrong geometry digest {actual}")
        (path / "model-geometry.frd").write_bytes(geometry)
        print(f"{name}: geometry-only SHA256 {actual}")

if __name__ == "__main__":
    main()
