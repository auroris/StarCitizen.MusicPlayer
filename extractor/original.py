from lib import *
import json, subprocess, concurrent.futures as cf, shutil

m = json.loads((out / "media.json").read_text())
d = out / "original"
d.mkdir(exist_ok=True)


def enrich(i):
    p = pathlib.Path("wem") / (i + ".wem")
    info = json.loads(
        subprocess.check_output(
            [
                pathlib.Path(os.environ["SC_TOOLS"]) / "vgm/vgmstream-cli.exe",
                "-m",
                "-I",
                p,
            ]
        )
    )
    assert info["numberOfSamples"] == m[i]["samples"], (
        i,
        info["numberOfSamples"],
        m[i]["samples"],
    )
    shutil.copyfile(p, d / p.name)
    m[i].update(
        original="original/" + p.name,
        encoding=info["encoding"],
        loopingInfo=info["loopingInfo"],
        channelLayout=info["channelLayout"],
    )


with cf.ThreadPoolExecutor(max_workers=8) as pool:
    list(pool.map(enrich, m))
(out / "media.json").write_text(json.dumps(m, indent=1))
print("loops", sum(bool(v["loopingInfo"]) for v in m.values()))
