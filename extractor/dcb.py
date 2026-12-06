from lib import *
import json, re, functools

b = pathlib.Path("game2.dcb").read_bytes()


def un(fmt, off):
    return struct.unpack_from("<" + fmt, b, off)


h = un("30I", 0)
ns, np, ne, nm, nr = h[4:9]
off = 120


def table(fmt, n):
    global off
    sz = struct.calcsize("<" + fmt)
    res = list(struct.iter_unpack("<" + fmt, b[off : off + sz * n]))
    off += sz * n
    return res


st = table("IiHHI", ns)
pr = table("IHHHH", np)
en = table("IHH", ne)
mp = table("II", nm)
ro = off
types = [1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 14, 10, 13, 15, 272, 528, 784]
formats = dict(
    zip(
        types,
        [
            "B",
            "b",
            "h",
            "i",
            "q",
            "B",
            "H",
            "I",
            "Q",
            "f",
            "d",
            "16s",
            "I",
            "I",
            "I",
            "II",
            "II",
            "I16s",
        ],
    )
)
sz = {t: struct.calcsize("<" + f) for t, f in formats.items()}


def txt(base, i):
    return b[base + i : b.index(0, base + i)].decode("utf8", "replace")


for rs in (32, 36):
    off = ro + rs * nr
    pool = {}
    for t in types[1:9] + [1] + types[9:]:
        pool[t] = off
        off += h[9 + types.index(t)] * sz[t]
    off += h[27] * 4
    vs = off
    names = vs + h[28]
    data = names + h[29]
    if txt(names, st[0][0]).isidentifier():
        break
print(rs, txt(names, st[0][0]))
records = {}
ref = {}
sizes = {}
for i in range(nr):
    p = ro + i * rs
    n, fn = un("II", p)
    t, g, k, size = un("I16sHH", p + rs - 24)
    name = txt(names, n)
    path = txt(vs, fn)
    records[(t, k)] = (name, path, g.hex())
    ref[g.hex()] = name
    sizes[t] = size


@functools.cache
def props(t):
    _, par, c, first, _ = st[t]
    return (props(par) if par >= 0 else []) + pr[first : first + c]


@functools.cache
def width(t):
    if t in sizes:
        return sizes[t]
    return sum(
        8 if c else width(ti) if typ == 16 else sz[typ] for _, ti, typ, c, _ in props(t)
    )


starts = {}
for count, t in mp:
    starts[t] = data
    if count:
        data += width(t) * count
assert data == len(b), (data, len(b))


def scalar(t, ti, off, depth):
    if t == 16:
        return obj(ti, off, depth + 1)
    v = un(formats[t], off)
    if t in (10, 13, 15):
        return txt(vs, v[0])
    if t == 784:
        return ref.get(v[1].hex(), v[1].hex())
    if t == 14:
        return v[0].hex()
    if t in (272, 528):
        k, j = v
        if k >= ns or j == 4294967295:
            return None
        if (k, j) in records:
            return records[k, j][0]
        if depth > 7:
            return [k, j]
        return obj(k, starts[k] + j * width(k), depth + 1)
    return v[0]


def obj(t, off, depth):
    d = {"$type": txt(names, st[t][0])}
    for n, ti, typ, conv, _ in props(t):
        key = txt(names, n)
        if conv:
            count, idx = un("II", off)
            off += 8
            if typ == 16:
                d[key] = [
                    obj(ti, starts[ti] + j * width(ti), depth + 1)
                    for j in range(idx, idx + count)
                ]
            else:
                d[key] = [
                    scalar(typ, ti, pool[typ] + j * sz[typ], depth)
                    for j in range(idx, idx + count)
                ]
        else:
            d[key] = scalar(typ, ti, off, depth)
            off += width(ti) if typ == 16 else sz[typ]
    return d


result = []
for (t, i), (name, path, g) in records.items():
    if "musiclogic" in (name + path).lower() or "/music/" in path.lower():
        result.append(
            dict(
                name=name,
                source=path,
                guidBytes=g,
                fields=obj(t, starts[t] + i * width(t), 0),
            )
        )
(out / "datacore.json").write_text(json.dumps(result, indent=1, allow_nan=False))
print(len(result))
