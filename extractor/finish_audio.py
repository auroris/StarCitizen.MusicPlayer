from lib import *
import json, subprocess, concurrent.futures as cf, wave, shutil

f, a = index("PTU")
lf, live = index("LIVE") if (base / "LIVE/Data.p4k").is_file() else (None, {})
by = {
    pathlib.PurePosixPath(p).stem: p for p in a if p.endswith(".wem") and "/Media/" in p
}
emb = json.load(open("embedded.json"))
ids = json.load(open("selectedmedia.json"))
raw = pathlib.Path("wem")
ff = next(
    (pathlib.Path(os.environ["SC_TOOLS"]) / "deps/imageio_ffmpeg/binaries").glob(
        "*.exe"
    )
)


def diff(p):
    return (
        "uncompared"
        if lf is None
        else "added"
        if p not in live
        else (
            "unchanged"
            if a[p][0][9] == live[p][0][9] and a[p][1][4:12] == live[p][1][4:12]
            else "changed"
        )
    )


raw.mkdir(exist_ok=True)
(out / "audio").mkdir(exist_ok=True)
meta = {}
for i in ids:
    if i not in by and i not in emb:
        continue
    if i in by:
        p = by[i]
    else:
        p, ofs, ln = emb[i]
    w = raw / (i + ".wem")
    if not w.exists():
        b = read(f, a[p])
        w.write_bytes(b if i in by else b[ofs : ofs + ln])
    meta[i] = dict(source=p, liveDiff=diff(p))


def convert(i):
    w = raw / (i + ".wem")
    head = w.read_bytes()[:256]
    k = head.index(b"fmt ")
    ch = struct.unpack_from("<H", head, k + 10)[0]
    target = out / "audio" / (i + (".wav" if ch > 2 else ".flac"))
    meta[i].update(audio="audio/" + target.name, channels=ch)
    if not target.exists() or target.stat().st_size < 44:
        tmp = raw / (i + ".wav")
        subprocess.run(
            [
                pathlib.Path(os.environ["SC_TOOLS"]) / "vgm/vgmstream-cli.exe",
                "-i",
                "-o",
                tmp,
                w,
            ],
            stdout=subprocess.DEVNULL,
            check=True,
        )
        if ch > 2:
            shutil.move(tmp, target)
        else:
            subprocess.run(
                [
                    ff,
                    "-loglevel",
                    "error",
                    "-y",
                    "-i",
                    tmp,
                    "-compression_level",
                    "1",
                    target,
                ],
                check=True,
            )
            tmp.unlink()
    if ch > 2:
        (out / "audio" / (i + ".flac")).unlink(missing_ok=True)


with cf.ThreadPoolExecutor(max_workers=8) as pool:
    list(pool.map(convert, meta))
(out / "media.json").write_text(json.dumps(meta, indent=1))
print("media", len(meta), "unmapped", set(ids) - meta.keys())
sources = {p: diff(p) for p in a if (out / "sources" / p).is_file()}
(out / "live-diff.json").write_text(json.dumps(sources, indent=1))
