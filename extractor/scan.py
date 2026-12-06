from lib import *
from xmlconv import decode, E
import json, re

f, a = index("PTU")
res = []
other = []
embedded = {}
for p, item in a.items():
    if p.endswith(".bnk"):
        d = read(f, item)
        pos = 0
        counts = collections.Counter()
        didx = None
        data = None
        while pos + 8 <= len(d):
            tag = d[pos : pos + 4]
            size = struct.unpack_from("<I", d, pos + 4)[0]
            start = pos + 8
            pos = start + size
            if tag == b"DIDX":
                didx = d[start:pos]
            if tag == b"DATA":
                data = start
            if tag != b"HIRC":
                continue
            j = start + 4
            while j + 5 <= pos:
                typ, ln = struct.unpack_from("<BI", d, j)
                counts[typ] += 1
                j += 5 + ln
        if didx and data:
            for i, ofs, ln in struct.iter_unpack("<III", didx):
                embedded[str(i)] = (p, data + ofs, ln)
        if (
            any(counts[t] for t in (10, 11, 12, 13))
            and not (out / "sources" / p).exists()
        ):
            other.append([p, dict(counts)])
    if p.endswith(".xml") and "/GameAudio/" in p and not (out / "sources" / p).exists():
        d = read(f, item)
        if not re.search(rb"music|jukebox|soundtrack|piano", d, re.I):
            continue
        try:
            r = decode(d) if d.startswith(b"CryXmlB") else E.fromstring(d)
        except Exception:
            continue
        for trig in r.findall(".//ATLTrigger"):
            for ev in trig.findall("WwiseEvent"):
                if re.search(
                    "music|jukebox|soundtrack|piano|(?:^|_)mus_",
                    str(trig.attrib) + str(ev.attrib),
                    re.I,
                ):
                    res.append(dict(file=p, trigger=trig.attrib, event=ev.attrib))
pathlib.Path("embedded.json").write_text(json.dumps(embedded))
(out / "additional-triggers.json").write_text(json.dumps(res, indent=1))
print("extra banks", other, "extra triggers", len(res), flush=True)
pathlib.Path("other.json").write_text(json.dumps(other))
