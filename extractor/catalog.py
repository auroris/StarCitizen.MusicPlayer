from lib import *
import json, re, xml.etree.ElementTree as E


def save(name, data):
    (out / name).write_text(
        json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf8"
    )


def hashid(s):
    h = 2166136261
    for b in s.lower().encode():
        h = (h * 16777619 & 0xFFFFFFFF) ^ b
    return str(h)


def compact(e):
    if e.tag == "field":
        s = e.get("value")
        fmt = e.get("valuefmt", "")
        if "[" in fmt:
            return {"value": s, "label": fmt.split("[", 1)[1].rstrip("]")}
        return s
    d = {}
    for x in e:
        k = x.get("name")
        v = compact(x)
        if v == {}:
            continue
        d.setdefault(k, []).append(v)
    return {k: v[0] if len(v) == 1 else v for k, v in d.items()}


def vals(e, k):
    return [v.get("value") for v in e.findall('.//field[@name="' + k + '"]')]


def suite(p):
    return p.stem.startswith(("MUS_", "ENVP_Music", "ENVA_Music", "MXGS_"))


extra = json.loads((out / "additional-triggers.json").read_text())
names = {}


def trigger(t, ev, p):
    n = ev.get("wwise_name", "")
    if n:
        names.setdefault(hashid(n), []).append(
            dict(name=n, atl=t.get("atl_name"), path=t.get("path"), source=p)
        )


for p in (out / "sources/Data/Libs/GameAudio").glob("*.xml"):
    for t in E.parse(p).iter("ATLTrigger"):
        for ev in t.findall("WwiseEvent"):
            trigger(t.attrib, ev.attrib, p.relative_to(out / "sources").as_posix())
for row in extra:
    if "DXHM" not in row["file"]:
        trigger(row["trigger"], row["event"], row["file"])
nodes = {}
music = set()
branches = collections.defaultdict(list)
for p in (out / "hierarchy").glob("*.xml"):
    if p.stem in ["Init", "AUXB_VERB_Music_Surround"]:
        continue
    for _, e in E.iterparse(p):
        t = e.get("name", "")
        if (
            e.tag != "object"
            or not t.startswith("CAk")
            or e.find('field[@name="ulID"]') is None
        ):
            continue
        i = e.find('field[@name="ulID"]').get("value")
        n = {"type": t, "bank": p.stem}
        for key, k in [
            ("children", "ulChildID"),
            ("actions", "ulActionID"),
            ("media", "sourceID"),
            ("parent", "DirectParentID"),
        ]:
            v = list(dict.fromkeys(vals(e, k)))
            if v:
                n[key] = v
        if t.startswith("CAkAction"):
            n["action"] = {
                x.get("name"): x.get("value")
                for x in e.iter("field")
                if x.get("name")
                in [
                    "idExt",
                    "ulSwitchGroupID",
                    "ulSwitchStateID",
                    "ulStateGroupID",
                    "ulTargetStateID",
                ]
            }
        for tag in [
            "AkDecisionTree",
            "AkMeterInfo",
            "Children",
            "pRules",
            "pArrayMarkers",
            "pPlaylist",
            "pPlayList",
            "pArguments",
            "pItems",
            "pStingers",
            "pRTPCMgr",
            "pStateChunks",
            "pProps",
            "pSwitchGroups",
        ]:
            items = [compact(x) for x in e.iter() if x.get("name") == tag and len(x)]
            if items:
                n[tag] = items[0] if len(items) == 1 else items
        for k in [
            "fDuration",
            "eTrackType",
            "uNumSubTrack",
            "eMode",
            "bIsOverrideParent",
            "eVirtualQueueBehavior",
        ]:
            v = e.find('.//field[@name="' + k + '"]')
            if v is not None:
                n[k] = compact(v)
        gs = vals(e, "ulGroup")

        def visit(o, path):
            for child in o.findall("list/object"):
                key = child.find('field[@name="key"]').get("value")
                chain = path + ([key] if o.get("name") == "Node" else [])
                leaf = child.find('field[@name="audioNodeId"]')
                if leaf is not None:
                    for g, v in zip(gs, chain):
                        if v != "0":
                            branches[(g, v)].append(
                                {
                                    "container": i,
                                    "node": leaf.get("value"),
                                    "conditions": list(zip(gs, chain)),
                                }
                            )
                visit(child, chain)

        dt = e.find('.//object[@name="AkDecisionTree"]')
        if dt is not None:
            visit(dt, [])
        if suite(p):
            music.add(i)
        if i not in nodes or suite(p):
            nodes[i] = n
        e.clear()
keep = set(music)
cues = []


def descend(i, seen):
    if i in seen or i not in nodes:
        return set()
    seen.add(i)
    n = nodes[i]
    outids = set(n.get("media", []))
    for j in n.get("children", []):
        outids.update(descend(j, seen))
    return outids


for i, trigs in names.items():
    n = nodes.get(i, {})
    actions = []
    choices = []
    direct = set()
    visited = set()

    def event(j):
        if j in visited:
            return
        visited.add(j)
        keep.add(j)
        for ai in nodes.get(j, {}).get("actions", []):
            keep.add(ai)
            a = nodes.get(ai, {})
            t = a.get("type", "unresolved")
            x = a.get("action", {})
            actions.append(dict(id=ai, type=t, **x))
            if t == "CAkActionPlayEvent":
                event(x.get("idExt"))
            if t == "CAkActionPlay":
                direct.update(descend(x.get("idExt"), keep2))
            g = x.get("ulSwitchGroupID", x.get("ulStateGroupID"))
            v = x.get("ulSwitchStateID", x.get("ulTargetStateID"))
            choices.extend(branches.get((g, v), []))

    keep2 = set()
    event(i)
    keep.update(keep2)
    cues.append(
        dict(
            id=i,
            name=trigs[0]["name"],
            bindings=trigs,
            actions=actions,
            directMedia=sorted(direct),
            conditionalBranches=choices,
        )
    )
selected = {i: n for i, n in nodes.items() if i in keep}
save("nodes.json", selected)
save("cues.json", cues)
newmedia = {i for n in selected.values() for i in n.get("media", []) if i != "0"}
pathlib.Path("selectedmedia.json").write_text(json.dumps(sorted(newmedia)))
print(
    len(cues),
    len(selected),
    len(newmedia),
    sum(bool(c["conditionalBranches"]) for c in cues),
    sum(bool(c["directMedia"]) for c in cues),
)
