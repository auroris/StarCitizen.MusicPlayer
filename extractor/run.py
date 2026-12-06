"""Prepare pinned extraction tools and publish a fresh PTU catalog."""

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
parser.add_argument(
    "--install", type=Path, default=Path(r"D:\Star Citizen\StarCitizen")
)
parser.add_argument(
    "--output", type=Path, default=source.parent.parent / "Music" / "PTU"
)
parser.add_argument("--setup", action="store_true")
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
install = args.install.resolve()
if (install / "Data.p4k").exists() and install.name.upper() == "PTU":
    install = install.parent
if not (install / "PTU" / "Data.p4k").is_file():
    sys.exit("Expected PTU/Data.p4k under --install")
dest = args.output.resolve()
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
        SC_OUTPUT=str(stage),
        PYTHONPATH=str(tools / "deps"),
        SC_TOOLS=str(tools),
    )
    for step in "unpack xmlconv dump scan extra catalog game dcb finish_audio finalize original manifest".split():
        print(f"Extracting: {step}", flush=True)
        run(sys.executable, source / (step + ".py"), cwd=work, env=env)
    stage.rename(dest)
print(f"Catalog ready: {dest}")
