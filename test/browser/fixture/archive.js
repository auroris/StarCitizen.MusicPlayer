// The made-up game archive the browser tests open: small, quick to write, and
// shaped so that every part of the player has something to show. Beside a
// lone sound ("Theme") it holds one interactive-music cue, "Music_Frontier",
// whose switch container picks a playlist by the state of "Situation"
// ("Calm" or "Combat"). Calm's playlist plays two segments in turn and loops;
// Combat's plays its own segment, then Calm's first, once, so that segment
// is shared by both cues. Each segment has two layers. Every
// recording is a tone the decoder really plays, so playback, meters and
// Music Logic run on it as on the game's.
import fs from "node:fs";
import path from "node:path";
import { p4kPieces } from "../../helpers/p4k-builder.js";
import { PATHS, themeBank } from "../../helpers/music-archive.js";
import {
  bank, base, hircObject, musicNode, playlistItem, rules, source, w,
} from "../../helpers/bank-builder.js";
import { wwiseId } from "../../../extractor/fnv.ts";

export const RICH = {
  trigger: "Music_Frontier",
  event: "Play_Music_Frontier",
  group: "Situation",
  states: ["Calm", "Combat"],
  parameter: "Intensity",
  bank: "Data/Sounds/wwise/MUS_Frontier.bnk",
  // Eight seconds: four bars at 120 beats a minute.
  segmentMs: 8000,
};

// `seconds` of a tone at `hz`, as a 16-bit PCM WAV, faded in and out.
export function tone(hz, { seconds = 6, rate = 48000, channels = 2 } = {}) {
  const frames = Math.round(seconds * rate),
    data = Buffer.alloc(frames * channels * 2);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * 9000 * Math.min(1, i / 4000, (frames - i) / 4000));
    for (let c = 0; c < channels; c++) data.writeInt16LE(v, (i * channels + c) * 2);
  }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8, "latin1");
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * channels * 2, 28);
  head.writeUInt16LE(channels * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36, "latin1");
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

// Object ids in the interactive-music bank.
const ID = {
  action: 3000, switch: 3100, playlists: [3200, 3201], segments: [3300, 3301, 3302],
  tracks: [[3400, 3401], [3402, 3403], [3404, 3405]], media: [[501, 502], [503, 504], [505, 506]],
  // Which segments each playlist plays, in order.
  plays: [[3300, 3302], [3301, 3300]],
  // Which playlist each segment is filed under.
  parents: [3200, 3201, 3200],
};
export const RICH_MEDIA = ID.media.flat();
const HZ = { 501: 220, 502: 330, 503: 294, 504: 440, 505: 247, 506: 370 };

// What the game changes on a layer: Calm's first layer is 6 dB quieter in
// Combat, and its second follows the "Intensity" game parameter, silent at 0
// and full at 100.
const LAYER_SYNC = {
  3400: { states: { groups: [{ id: wwiseId(RICH.group), states: [{ id: wwiseId("Combat"), props: [[0, -6]] }] }] } },
  3401: { rtpc: [{ rtpcId: wwiseId(RICH.parameter), param: 0, points: [[0, -96], [100, 0]] }] },
};
function track(id, segment, media, ms) {
  const clip = w().u32(0).id(media).id(0).id(0).d64(0).d64(0).d64(0).d64(ms).build();
  return hircObject(11, id,
    w().u32(1).raw(source({ media, stream: 2 })).zeros(1).u32(1).raw(clip).u32(0).u32(0).build(),
    base({ parent: segment, ...LAYER_SYNC[id] }),
    w().u8(0).s32(0).build());
}
function segment(id, parent, tracks, ms) {
  return hircObject(10, id,
    musicNode({ base: { parent }, children: tracks, meter: { gridPeriod: 2000, tempo: 120 } }),
    w().d64(ms).u32(2).id(43573010).d64(0).str("Entry").id(1539036744).d64(ms).str("Exit").build());
}
function playlist(id, parent, segments, loop) {
  return hircObject(13, id,
    musicNode({ base: { parent }, children: segments, meter: { gridPeriod: 2000, tempo: 120 } }),
    rules([{ src: [-1], dst: [-1], sync: 2 }]),
    w().u32(1 + segments.length).build(),
    playlistItem({ id: id + 50, rsType: 0, loop,
      children: segments.map((segment, i) => ({ segment, id: id + 51 + i, rsType: -1 })) }));
}
// A switch container over one state group: a root node, then one leaf per state.
function switchContainer(id, group, keys, targets) {
  const nodes = w().id(0).u16(1).u16(keys.length).u16(50).u16(100);
  keys.forEach((key, i) => nodes.id(key).id(targets[i]).u16(50).u16(100));
  const tree = nodes.build();
  return hircObject(12, id,
    musicNode({ children: targets, meter: { gridPeriod: 2000, tempo: 120 } }),
    rules([{ src: [-1], dst: [-1], sync: 2, srcFade: { time: 500 }, dstFade: { time: 500 } }]),
    w().u8(0).u32(1).id(group).u8(1).u32(tree.length).u8(0).raw(tree).build());
}
export function richBank() {
  const ms = RICH.segmentMs;
  const objects = [
    hircObject(4, wwiseId(RICH.event), w().vari(1).id(ID.action).build()),
    hircObject(3, ID.action, w().u16(0x0400).id(ID.switch).zeros(3).build()),
    switchContainer(ID.switch, wwiseId(RICH.group), RICH.states.map(wwiseId), ID.playlists),
  ];
  // Calm loops for ever, Combat plays once.
  ID.playlists.forEach((list, i) => objects.push(playlist(list, ID.switch, ID.plays[i], i === 0 ? 0 : 1)));
  ID.segments.forEach((seg, i) => {
    objects.push(segment(seg, ID.parents[i], ID.tracks[i], ms));
    ID.tracks[i].forEach((t, k) => objects.push(track(t, seg, ID.media[i][k], ms)));
  });
  return bank({ objects });
}

const XML = `<ATLConfig>
<ATLTrigger atl_name="Theme"><WwiseEvent wwise_name="Play_Theme"/></ATLTrigger>
<ATLTrigger atl_name="${RICH.trigger}"><WwiseEvent wwise_name="${RICH.event}"/></ATLTrigger>
<ATLSwitch atl_name="${RICH.group}">${RICH.states.map((s) =>
  `<ATLSwitchState atl_name="${s}"><WwiseState wwise_name="${RICH.group}"/><WwiseState wwise_name="${s}"/></ATLSwitchState>`).join("")}</ATLSwitch>
<ATLRtpc atl_name="${RICH.parameter}"><WwiseRtpc wwise_name="${RICH.parameter}"/></ATLRtpc>
</ATLConfig>`;

// The archive's files, in the order they are written.
export function* files() {
  for (let i = 0; i < 200; i++)
    yield { name: `Data/Objects/Spaceships/Ships/AEGS/part_${i}.cgf`, data: Buffer.alloc(8, i & 255) };
  yield { name: PATHS.xml, data: Buffer.from(XML), zstd: true, encrypted: true };
  yield { name: PATHS.bank, data: themeBank([{ media: 123, stream: 2 }]), zstd: true };
  yield { name: RICH.bank, data: richBank(), zstd: true };
  yield { name: PATHS.wem(123), data: tone(523, { seconds: 6 }), room: 3000 };
  for (const id of RICH_MEDIA)
    yield { name: PATHS.wem(id), data: tone(HZ[id], { seconds: RICH.segmentMs / 1000 }), room: 1000 };
}

// Writes the archive and its build manifest into `folder` (made if missing),
// replacing any written before. Answers the archive's path.
export function writeArchive(folder) {
  fs.mkdirSync(folder, { recursive: true });
  const archive = path.join(folder, "Data.p4k");
  fs.writeFileSync(archive, Buffer.concat([...p4kPieces(files(), { spare: 136 })]));
  fs.writeFileSync(path.join(folder, "build_manifest.id"),
    JSON.stringify({ Data: { Version: "9.9.901.1", BuildId: "browser-tests" } }));
  return archive;
}
