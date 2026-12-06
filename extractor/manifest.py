from lib import *
import json


def rd(n):
    return json.loads((out / n).read_text(encoding="utf8"))


def save(n, d):
    (out / n).write_text(json.dumps(d, indent=1), encoding="utf8")


c = rd("cues.json")
n = rd("nodes.json")
m = rd("media.json")

segments = []
for i, v in n.items():
    if v["type"] != "CAkMusicSegment":
        continue
    tracks = []
    for j in v.get("children", []):
        tr = n.get(j, {})
        clips = tr.get("pPlaylist", {}).get("AkTrackSrcInfo", [])
        if isinstance(clips, dict):
            clips = [clips]
        tracks.append(dict(id=j, trackType=tr.get("eTrackType"), clips=clips))
    segments.append(
        dict(
            id=i,
            bank=v["bank"],
            durationMs=float(v["fDuration"]),
            markers=v.get("pArrayMarkers", {}),
            tracks=tracks,
        )
    )
save("segments.json", segments)


def version(build):
    p = base / build / "build_manifest.id"
    return json.loads(p.read_text())["Data"]["Version"] if p.exists() else None


standalone = [q for q in c if "audio" in q]
manifest = dict(
    build=version(channel),
    channel=channel,
    comparisonBuild=version(comparison) if comparison else None,
    events="cues.json",
    segments="segments.json",
    objects="nodes.json",
    media="media.json",
    gameLogic="datacore.json",
    assetDiff="live-diff.json",
    objectDiff="bank-object-diff.json",
    standalone=standalone,
    counts=dict(
        namedEvents=len(c) - len(standalone),
        segments=len(segments),
        media=len(m),
        standalone=len(standalone),
    ),
)
save("catalog.json", manifest)
