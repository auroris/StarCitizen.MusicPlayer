from lib import *
import re

f, a = index("PTU")
for p, item in a.items():
    s = pathlib.PurePosixPath(p).stem.lower()
    if p.endswith((".bnk", ".xml", ".ogg")) and (
        re.search("music|^mus_|^sc_mus_|jukebox|soundtrack", p, re.I) or s == "init"
    ):
        d = read(f, item)
        dest = out / "sources" / p
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(d)
        if "MusicLogic" in p:
            print(p, d[:70])
