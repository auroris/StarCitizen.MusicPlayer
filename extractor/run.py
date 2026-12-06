"""Prepare pinned extraction tools and build a catalog from the selected game install."""

import argparse
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.request import urlretrieve
from zipfile import ZipFile

source = Path(__file__).resolve().parent
tools = source.parent / ".extract-tools"
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--install", type=Path, help="Folder containing Data.p4k")
parser.add_argument("--output", type=Path)
parser.add_argument("--setup", action="store_true")
parser.add_argument(
    "--index-only", action="store_true", help="Build a desktop playback index"
)
parser.add_argument(
    "--compare", type=Path, help="Optional second install folder for export diffs"
)
args = parser.parse_args()
tools.mkdir(exist_ok=True)


def run(*cmd, **opts):
    subprocess.run(cmd, check=True, **opts)


def setup():
    run(
        sys.executable,
        "-m",
        "pip",
        "install",
        "--target",
        tools / "deps",
        "--upgrade",
        "zstandard==0.26.0",
        "pycryptodome==4.7.0",
        "imageio-ffmpeg==0.8.2",
    )
    parser_dir = tools / "wwiser"
    if not parser_dir.exists():
        run("git", "clone", "https://github.com/bnnm/wwiser.git", parser_dir)
    run(
        "git",
        "-C",
        parser_dir,
        "checkout",
        "--detach",
        "24eb88f3b2a99d54c1062d8438a7bd04be88335d",
    )
    archive = tools / "vgm.zip"
    urlretrieve(
        "https://github.com/vgmstream/vgmstream/releases/download/r2168/vgmstream-win64.zip",
        archive,
    )
    if (
        hashlib.sha256(archive.read_bytes()).hexdigest()
        != "692d45070852a35c1fa42726aa3c9de528e44eec925d37d99b1074256b99a229"
    ):
        sys.exit("vgmstream checksum mismatch")
    with ZipFile(archive) as z:
        z.extractall(tools / "vgm")
    (tools / "ready").touch()


if args.setup:
    setup()
    sys.exit()
if args.install is None:
    parser.error("--install must specify the folder containing Data.p4k")
folder = args.install.resolve()
if not (folder / "Data.p4k").is_file():
    parser.error(f"Data.p4k was not found in {folder}")
comparison = args.compare.resolve() if args.compare else None
if comparison and not (comparison / "Data.p4k").is_file():
    parser.error(f"Data.p4k was not found in {comparison}")
channel, install = folder.name, folder.parent
dest = (args.output or source.parent.parent / "Music" / channel).resolve()
if dest.exists():
    sys.exit(
        f"Catalog destination already exists: {dest}. Choose an unused --output folder."
    )
if not (tools / "ready").exists():
    setup()
dest.parent.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix=".music-extract-", dir=dest.parent) as temp:
    work = Path(temp)
    stage = work / "result"
    stage.mkdir()
    env = dict(
        os.environ,
        SC_INSTALL=str(install),
        SC_CHANNEL=channel,
        SC_COMPARE=str(comparison) if comparison else "",
        SC_OUTPUT=str(stage),
        PYTHONPATH=str(tools / "deps"),
        SC_TOOLS=str(tools),
    )
    env.pop("SC_INDEX_ONLY", None)
    steps = "unpack xmlconv dump scan extra catalog"
    if args.index_only:
        env["SC_INDEX_ONLY"] = "1"
        steps += " desktop_media finalize manifest"
    else:
        steps += " game dcb finish_audio finalize original manifest"
    for step in steps.split():
        print(f"Extracting: {step}", flush=True)
        run(sys.executable, source / (step + ".py"), cwd=work, env=env)
    if args.index_only:
        import json

        manifest = json.loads((stage / "catalog.json").read_text())
        result = {"build": manifest["build"]}
        for key in ("events", "media", "objects", "segments"):
            result[key] = json.loads((stage / manifest[key]).read_text(encoding="utf8"))
        result["entries"] = json.loads((stage / "entries.json").read_text())
        (work / "index.json").write_text(
            json.dumps(result, separators=(",", ":")), encoding="utf8"
        )
        (work / "index.json").rename(dest)
    else:
        stage.rename(dest)
print(f"Catalog ready: {dest}")
