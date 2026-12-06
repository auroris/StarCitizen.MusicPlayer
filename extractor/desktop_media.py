"""Collect seek offsets and decoder metadata without decoding PCM."""

import concurrent.futures
import json
import subprocess
import os
import pathlib
import struct
from lib import channel, base, out, index, read

archive, files = index()
wem_paths = {
    pathlib.PurePosixPath(p).stem: p
    for p in files
    if "/Media/" in p and p.endswith(".wem")
}
embedded = json.loads(pathlib.Path("embedded.json").read_text())
entries = {}
metadata = {}
decoder = pathlib.Path(os.environ["SC_TOOLS"]) / "vgm/vgmstream-cli.exe"


def descriptor(path):
    header, extra = files[path]
    size, packed, offset = struct.unpack_from("<QQQ", extra, 4)
    archive.seek(offset + 26)
    name, fields = struct.unpack("<HH", archive.read(4))
    return dict(
        offset=offset + 30 + name + fields,
        packed=packed,
        size=size,
        method=header[6],
        encrypted=bool(extra[168]),
    )


def inspect(item):
    id, path, entry = item
    file = pathlib.Path(id + ".wem")
    try:
        with open(base / channel / "Data.p4k", "rb") as f:
            data = read(f, files[path])
        if "start" in entry:
            data = data[entry["start"] : entry["start"] + entry["length"]]
        file.write_bytes(data)
        info = json.loads(subprocess.check_output([decoder, "-m", "-I", file]))
        rate = info["sampleRate"]
        return id, dict(
            audio="audio/" + id + ".wav",
            channels=info["channels"],
            sampleRate=rate,
            durationSeconds=info["numberOfSamples"] / rate,
            loopingInfo=info["loopingInfo"],
        )
    finally:
        file.unlink(missing_ok=True)


jobs = []
for id in json.loads(pathlib.Path("selectedmedia.json").read_text()):
    if id in wem_paths:
        path = wem_paths[id]
        entry = descriptor(path)
    elif id in embedded:
        path, start, length = embedded[id]
        entry = dict(descriptor(path), start=start, length=length)
    else:
        continue
    entries["audio/" + id + ".wav"] = entry
    jobs.append((id, path, entry))
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    print(f"Recordings: 0/{len(jobs)}", flush=True)
    for done, (id, info) in enumerate(pool.map(inspect, jobs), 1):
        metadata[id] = info
        if done % 10 == 0 or done == len(jobs):
            print(f"Recordings: {done}/{len(jobs)}", flush=True)
for p in files:
    if p.startswith("mods/JukeboxMusic/") and p.endswith(".ogg"):
        entries["sources/" + p] = descriptor(p)
(out / "entries.json").write_text(json.dumps(entries))
(out / "media.json").write_text(json.dumps(metadata))
