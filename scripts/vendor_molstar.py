"""Refresh the pinned upstream production viewer from an npm package archive.

Download molstar-5.11.0.tgz from the official npm registry, then run:
    python scripts/vendor_molstar.py /path/to/molstar-5.11.0.tgz
Only explicitly named members are read; archive paths are never extracted wholesale.
"""

from __future__ import annotations
import hashlib
import json
from pathlib import Path
import sys
import tarfile

VERSION = "5.11.0"


def vendor(archive: Path) -> None:
    root = Path(__file__).resolve().parents[1] / "src" / "caddforge_gui" / "static"
    with tarfile.open(archive, "r:gz") as handle:
        package = json.loads(handle.extractfile("package/package.json").read())
        if package["name"] != "molstar" or package["version"] != VERSION:
            raise ValueError(f"Expected the molstar {VERSION} npm package")
        for source, target in (
            ("package/build/viewer/molstar.js", root / "vendor/molstar/molstar.js"),
            ("package/build/viewer/molstar.css", root / "vendor/molstar/molstar.css"),
            ("package/LICENSE", root / "THIRD_PARTY_LICENSES/molstar/LICENSE"),
        ):
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(handle.extractfile(source).read())
    javascript = (root / "vendor/molstar/molstar.js").read_text()
    marker = javascript.rfind("/*! Bundled license information:")
    if marker < 0:
        raise ValueError("Upstream bundled licence notice is missing")
    (root / "THIRD_PARTY_LICENSES/molstar/BUNDLED-NOTICES.txt").write_text(
        javascript[marker:].split("//# sourceMappingURL")[0]
    )
    hashes = {
        name: hashlib.sha256((root / "vendor/molstar" / name).read_bytes()).hexdigest()
        for name in ("molstar.js", "molstar.css")
    }
    (root / "vendor/molstar/source.json").write_text(
        json.dumps(
            {
                "name": "molstar",
                "version": VERSION,
                "archive": f"https://registry.npmjs.org/molstar/-/molstar-{VERSION}.tgz",
                "archive_sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
                "sha256": hashes,
            },
            indent=2,
        )
        + "\n"
    )


if __name__ == "__main__":
    vendor(Path(sys.argv[1]))
