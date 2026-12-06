from dump import *
from xmlconv import decode, E

f, a = index("PTU")
for p in sorted(
    {
        x["file"]
        for x in json.loads((out / "additional-triggers.json").read_text())
        if "DXHM" not in x["file"]
    }
):
    d = read(f, a[p])
    r = decode(d) if d.startswith(b"CryXmlB") else E.fromstring(d)
    for bn in {x.get("wwise_name") for x in r.iter("WwiseFile")}:
        k = "Data/Sounds/wwise/" + bn
        if k not in a:
            continue
        dest = out / "sources" / k
        if dest.exists():
            continue
        dest.write_bytes(read(f, a[k]))
        dump(dest)
