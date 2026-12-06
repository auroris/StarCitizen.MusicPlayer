import zipfile as z, struct, pathlib, sys, collections
import os

base = pathlib.Path(os.environ["SC_INSTALL"])
out = pathlib.Path(os.environ["SC_OUTPUT"])


channel = os.environ["SC_CHANNEL"]
comparison = os.environ.get("SC_COMPARE")


def index(build=channel):
    f = open(base / build / "Data.p4k", "rb")
    e = z._EndRecData(f)
    f.seek(e[6])
    b = f.read(e[5])
    i = 0
    a = {}
    while b[i : i + 4] == b"PK\x01\x02":
        h = struct.unpack_from(z.structCentralDir, b, i)
        n, x, c = h[12:15]
        p = b[i + 46 : i + 46 + n].decode().replace(chr(92), "/")
        extra = b[i + 46 + n : i + 46 + n + x]
        i += 46 + n + x + c
        if not any(
            k in p.lower()
            for k in (
                "wwise",
                "music",
                "gameaudio",
                ".ogg",
                "soundbank",
                "jukebox",
                "soundtrack",
            )
        ):
            continue
        path = pathlib.PureWindowsPath(p)
        if path.anchor or ".." in path.parts or ":" in p:
            raise ValueError("Unsafe archive path")
        a[p] = (h, extra)
    return f, a


import io, zlib

sys.path.insert(0, str(pathlib.Path(__file__).parent / "deps"))
import zstandard
from Crypto.Cipher import AES


def read(f, item):
    h, x = item
    size, cs, off = struct.unpack_from("<QQQ", x, 4)
    f.seek(off)
    hdr = f.read(30)
    n, ex = struct.unpack_from("<HH", hdr, 26)
    f.seek(n + ex, 1)
    d = f.read(cs)
    if x[168]:
        d = AES.new(
            bytes.fromhex("5e7a2002302eeb1a3bb617c30fde1e47"), AES.MODE_CBC, bytes(16)
        ).decrypt(d)
    if h[6] == 100:
        d = (
            zstandard.ZstdDecompressor()
            .stream_reader(io.BytesIO(d), read_across_frames=False)
            .read(size)
        )
    d = d[:size]
    assert len(d) == size
    return d
