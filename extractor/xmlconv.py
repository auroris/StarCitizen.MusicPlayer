from lib import *
import xml.etree.ElementTree as E


def decode(b):
    _, no, n, ao, ac, co, cc, so, ss = struct.unpack_from("<9I", b, 8)

    def s(i):
        return b[so + i : b.index(0, so + i)].decode()

    def node(i):
        t, v, na, nc, _, fa, fc, _ = struct.unpack_from("<IIHHIIII", b, no + 28 * i)
        el = E.Element(s(t))
        for j in range(fa, fa + na):
            k, vv = struct.unpack_from("<II", b, ao + j * 8)
            el.set(s(k), s(vv))
        if s(v):
            el.text = s(v)
        for j in range(fc, fc + nc):
            el.append(node(struct.unpack_from("<I", b, co + j * 4)[0]))
        return el

    return node(0)


for p in (out / "sources").rglob("*.xml"):
    b = p.read_bytes()
    if b.startswith(b"CryXmlB"):
        root = decode(b)
        E.indent(root)
        p.write_bytes(E.tostring(root, encoding="utf-8"))
