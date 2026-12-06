from lib import *
import re, json

f = open(base / channel / "Data.p4k", "rb")
e = z._EndRecData(f)
f.seek(e[6])
b = f.read(e[5])
i = 0
hits = []
sz = 0
while b[i : i + 4] == b"PK\x01\x02":
    h = struct.unpack_from(z.structCentralDir, b, i)
    n, x, c = h[12:15]
    p = b[i + 46 : i + 46 + n].decode().replace(chr(92), "/")
    extra = b[i + 46 + n : i + 46 + n + x]
    i += 46 + n + x + c
    if p.lower().endswith(".dcb"):
        print(p, struct.unpack_from("<Q", extra, 4), flush=True)
        if "game2.dcb" in p.lower():
            d = read(f, (h, extra))
            pathlib.Path("game2.dcb").write_bytes(d)
            del d
    if not p.lower().endswith((".xml", ".lua", ".soc")) or "/GameAudio/" in p:
        continue
    if not any(
        k in p.lower() for k in ["/subsumption/", "/mission", "/music", "/scripts/"]
    ):
        continue
    d = read(f, (h, extra))
    sz += 1
    vals = [
        s.decode("utf8", "replace")
        for s in re.findall(rb"[ -~]{5,}", d)
        if re.search(
            rb"(?:MUS_|Play_Music|MusicLogic|MusicState|MusicTrigger|MusicMood)",
            s,
            re.I,
        )
    ]
    if vals:
        hits.append(dict(source=p, strings=list(dict.fromkeys(s[:1500] for s in vals))))
(out / "gameplay-references.json").write_text(json.dumps(hits, indent=1))
print("scanned", sz, "matched", len(hits))
