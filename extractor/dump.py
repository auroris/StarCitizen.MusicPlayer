from lib import *
import subprocess, json, re

bankdir = out / "sources/Data/Sounds/wwise"
q = out / "hierarchy"
q.mkdir(parents=True, exist_ok=True)


def dump(p):
    subprocess.run(
        [
            sys.executable,
            pathlib.Path(os.environ["SC_TOOLS"]) / "wwiser/wwiser.py",
            "-d",
            "xml",
            "-dn",
            str(q / p.stem),
            str(p),
        ],
        stdout=subprocess.DEVNULL,
        check=True,
    )


if __name__ == "__main__":
    for p in bankdir.glob("*.bnk"):
        dump(p)
