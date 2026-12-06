from lib import *
import json, wave, collections as C


def load(n):
    return json.loads((out / n).read_text(encoding="utf8"))


def save(n, d):
    (out / n).write_text(json.dumps(d, indent=1, ensure_ascii=False), encoding="utf8")


m = load("media.json")
n = load("nodes.json")
c = load("cues.json")
if not os.getenv("SC_INDEX_ONLY"):
    for i, v in m.items():
        p = out / v["audio"]
        if p.suffix == ".flac":
            with p.open("rb") as f:
                b = f.read(42)
                assert b[:4] == b"fLaC"
                val = int.from_bytes(b[18:26], "big")
                rate = val >> 44
                samples = val & ((1 << 36) - 1)
                assert ((val >> 41) & 7) + 1 == v["channels"]
        else:
            with wave.open(str(p)) as f:
                rate = f.getframerate()
                samples = f.getnframes()
                assert f.getnchannels() == v["channels"]
        assert samples > 0
        v.update(sampleRate=rate, samples=samples, durationSeconds=samples / rate)
    save("media.json", m)
st = C.defaultdict(list)
for i, v in n.items():
    s = v.get("pStingers", {})
    s = s.get("CAkStinger", []) if isinstance(s, dict) else []
    for e in s if isinstance(s, list) else [s]:
        st[e["TriggerID"]].append(dict(container=i, **e))
for q in c:
    q["stingers"] = [
        v
        for a in q["actions"]
        if a["type"] == "CAkActionTrigger"
        for v in st[a["idExt"]]
    ]
for p in (out / "sources/mods/JukeboxMusic").glob("*.ogg"):
    c.append(
        dict(
            id=p.stem,
            name=p.stem,
            audio=p.relative_to(out).as_posix(),
            source=p.relative_to(out / "sources").as_posix(),
        )
    )
save("cues.json", c)
if os.getenv("SC_INDEX_ONLY"):
    sys.exit(0)
f, a = index()
lf, la = index("LIVE") if (base / "LIVE/Data.p4k").is_file() else (None, {})


def items(data):
    pos = 0
    res = {}
    while pos < len(data):
        tag = data[pos : pos + 4]
        end = pos + 8 + struct.unpack_from("<I", data, pos + 4)[0]
        if tag == b"HIRC":
            j = pos + 12
            while j < end:
                t, l, i = struct.unpack_from("<BII", data, j)
                res[str(i)] = (t, zlib.crc32(data[j : j + l + 5]))
                j += l + 5
        pos = end
    return res


diff = {}
for p in load("live-diff.json") if lf else []:
    if not p.endswith(".bnk") or not any(
        k in p for k in ("/MUS_", "/ENVP_Music", "/ENVA_Music")
    ):
        continue
    u = items(read(f, a[p]))
    l = items(read(lf, la[p])) if p in la else {}
    diff[p] = {
        "added": sorted(u.keys() - l.keys()),
        "removed": sorted(l.keys() - u.keys()),
        "changed": [i for i in u.keys() & l.keys() if u[i] != l[i]],
    }
save("bank-object-diff.json", diff)
print("total bytes", sum((out / v["audio"]).stat().st_size for v in m.values()))
