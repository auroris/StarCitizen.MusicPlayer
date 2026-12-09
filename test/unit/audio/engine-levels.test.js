// Clip timing and layer levels (src/audio/engine-levels.ts): the mixer's strip
// reads the same clips with or without a voice playing.
import test from "node:test";
import assert from "node:assert/strict";
import { clipGainAt, clipParts, inheritedDb, previewLayerDb, voiceLayerDb } from "../../../src/audio/engine-levels.ts";

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-9, msg + ": " + a + " vs " + b);
const volume = (db) => ({ pProps: { AkPropBundle: { pID: { label: "Volume" }, pValue: String(db) } } });
const point = (x, y, shape = "Linear") => ({ From: String(x), To: String(y), Interp: { label: shape } });
// A fade-in from silence over the clip's first two seconds.
const fadeIn = { uClipIndex: "0", eAutoType: { label: "FadeIn" }, pArrayGraphPoints: { AkRTPCGraphPoint: [point(0, 0), point(2, 1)] } };

function world() {
  const clip = { trackID: "0", sourceID: "m", fPlayAt: "1000", fBeginTrimOffset: "0", fEndTrimOffset: "0", fSrcDuration: "4000" };
  const track = { id: "t", clips: [clip, { ...clip, trackID: "1", sourceID: "none" }] };
  return {
    segment: { id: "s", tracks: [track] },
    track,
    media: { m: { audio: "m.ogg", sampleRate: 48000 } },
    nodes: { s: volume(-6), t: { pItems: { AkClipAutomation: fadeIn } } },
  };
}

test("clipParts lists a sub-track's clips with timing and automation, opening no stream unless asked", () => {
  const w = world();
  const [c] = clipParts(w.track, "0", w.nodes, w.media);
  assert.deepEqual({ at: c.at, length: c.length, path: c.path, track: c.track, take: c.take }, { at: 1, length: 4, path: "m.ogg", track: "t", take: "0" });
  assert.deepEqual(c.envelopes, [fadeIn]);
  assert.equal("stream" in c, false);
  assert.deepEqual(clipParts(w.track, "1", w.nodes, w.media), [], "a sub-track without media plays nothing");
  const asked = [];
  const [s] = clipParts(w.track, "0", w.nodes, w.media, (path, clip) => (asked.push([path, clip.sourceID]), "stream"));
  assert.equal(s.stream, "stream");
  assert.deepEqual(asked, [["m.ogg", "m"]]);
});

test("clipGainAt follows a clip's envelopes while it sounds, and is null outside it", () => {
  const w = world();
  const [c] = clipParts(w.track, "0", w.nodes, w.media);
  assert.equal(clipGainAt(c, 0.5), null, "before it");
  near(clipGainAt(c, 1), 0, "the fade's start");
  near(clipGainAt(c, 2), 0.5, "half way through the fade");
  near(clipGainAt(c, 4), 1, "after it");
  assert.equal(clipGainAt(c, 5), null, "after its end");
});

test("previewLayerDb is the loudest clip at the cursor through the inherited levels, or the listener's", () => {
  const w = world();
  near(inheritedDb("s", w.nodes), -6, "the piece's volume, which its tracks inherit");
  const db = (position, mix = {}) =>
    previewLayerDb({ segment: w.segment, track: w.track, take: "0", position, mix, nodes: w.nodes, media: w.media, sync: {}, settings: {}, now: 0 });
  near(db(2), -6 + 20 * Math.log10(0.5), "half way through the fade-in");
  near(db(4, { levels: { t: -3 } }), -3, "the listener's level replaces the authored ones");
  assert.equal(db(0.5), -Infinity, "nothing sounds");
  assert.equal(db(2, { mutes: ["t"] }), -Infinity);
});

test("voiceLayerDb reads a sounding voice: input, master, faders unless overridden, loudest clip", () => {
  const fader = (g) => ({ at: () => g });
  const voice = {
    master: { gain: { value: 0.5 } },
    layers: new Map([["t", { input: { gain: { value: 1 } }, overridden: false }]]),
    faders: new Map([["t", fader(0.5)], ["s", fader(0.5)]]),
    stateFaders: new Map([["s", fader(0.5)]]),
    clipGains: new Map([["t", [{ start: 0, end: 5, gains: [{ value: 0.5 }, { value: 0.5 }] }, { start: 0, end: 2, gains: [{ value: 1 }] }]]]),
  };
  near(voiceLayerDb(voice, "t", ["s"], 1), 20 * Math.log10(0.5 * 0.125 * 1), "the second clip is the loudest");
  near(voiceLayerDb(voice, "t", ["s"], 3), 20 * Math.log10(0.5 * 0.125 * 0.25));
  voice.layers.get("t").overridden = true;
  near(voiceLayerDb(voice, "t", ["s"], 3), 20 * Math.log10(0.5 * 0.25), "a manual level bypasses the game's faders");
  assert.equal(voiceLayerDb(voice, "other", [], 3), -Infinity, "no layer");
});
