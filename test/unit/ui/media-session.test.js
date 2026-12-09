import test from "node:test";
import assert from "node:assert/strict";
import { createMediaSession, mediaSessionHandlers, mediaSessionModel } from "../../../src/ui/shell/media-session.ts";
import { adjacentVariation } from "../../../src/catalog/variation-state.ts";

const cue = { name: "Moonlight", locations: new Set(["Area18", "Lorville"]) };
const library = (fields = {}) => ({
  liveMode: false,
  snapshot: null,
  selected: cue,
  segment: { id: "s2" },
  choices: ["s1", "s2", "s3"],
  running: false,
  storedPosition: 0,
  ...fields,
});

test("media session model: Music Logic shows the current piece and phase", () => {
  for (const [phase, state] of [
    ["playing", "playing"],
    ["paused", "paused"],
    ["stopped", "none"],
    ["setup", "none"],
  ])
    assert.deepEqual(
      mediaSessionModel(library({ liveMode: true, snapshot: { phase, current: { name: "Battle" } } })),
      {
        metadata: { title: "Battle", artist: "Star Citizen", album: "Music Logic" },
        playbackState: state,
      },
    );
  assert.equal(
    mediaSessionModel(library({ liveMode: true, snapshot: { phase: "setup", current: null } })).metadata.title,
    "Music Logic",
  );
});

test("media session model: Music Logic without a session falls back to the Library", () => {
  assert.equal(mediaSessionModel(library({ liveMode: true })).metadata.title, "Moonlight (#2)");
});

test("media session model: nothing selected leaves the metadata and shows none", () => {
  assert.deepEqual(mediaSessionModel(library({ selected: undefined, running: true })), {
    metadata: null,
    playbackState: "none",
  });
});

test("media session model: the Library selection", () => {
  assert.deepEqual(mediaSessionModel(library()), {
    metadata: { title: "Moonlight (#2)", artist: "Star Citizen", album: "Area18 · Lorville" },
    playbackState: "none",
  });
  assert.equal(mediaSessionModel(library({ running: true, storedPosition: 3 })).playbackState, "playing");
  assert.equal(mediaSessionModel(library({ storedPosition: 3 })).playbackState, "paused");
  assert.equal(mediaSessionModel(library({ choices: ["s2"] })).metadata.title, "Moonlight");
  assert.equal(mediaSessionModel(library({ segment: null })).metadata.title, "Moonlight");
  assert.equal(
    mediaSessionModel(library({ selected: { name: "X", locations: new Set() } })).metadata.album,
    "Music Library",
  );
});

class FakeMetadata {
  constructor(fields) {
    Object.assign(this, fields);
  }
}

function fakeSession({ unsupported = [] } = {}) {
  return {
    handlers: {},
    metadata: null,
    playbackState: "none",
    setActionHandler(action, fn) {
      if (unsupported.includes(action)) throw new TypeError("unsupported " + action);
      this.handlers[action] = fn;
    },
  };
}

test("media session: registers handlers, skipping unsupported actions", () => {
  const session = fakeSession({ unsupported: ["stop"] });
  const calls = [];
  const handlers = Object.fromEntries(
    ["play", "pause", "stop", "previoustrack", "nexttrack"].map((a) => [a, () => calls.push(a)]),
  );
  createMediaSession({ mediaSession: session, MediaMetadata: FakeMetadata, handlers });
  assert.deepEqual(Object.keys(session.handlers), ["play", "pause", "previoustrack", "nexttrack"]);
  session.handlers.nexttrack();
  assert.deepEqual(calls, ["nexttrack"]);
});

test("media session: update applies metadata and playback state", () => {
  const session = fakeSession();
  const media = createMediaSession({ mediaSession: session, MediaMetadata: FakeMetadata });
  media.update(mediaSessionModel(library({ running: true })));
  assert.ok(session.metadata instanceof FakeMetadata);
  assert.equal(session.metadata.title, "Moonlight (#2)");
  assert.equal(session.playbackState, "playing");
  const before = session.metadata;
  media.update(mediaSessionModel(library({ selected: null })));
  assert.equal(session.metadata, before, "metadata kept when nothing is selected");
  assert.equal(session.playbackState, "none");
});

test("media session: no MediaMetadata sets only the state; no session does nothing", () => {
  const session = fakeSession();
  createMediaSession({ mediaSession: session, MediaMetadata: null }).update(
    mediaSessionModel(library({ storedPosition: 1 })),
  );
  assert.equal(session.metadata, null);
  assert.equal(session.playbackState, "paused");
  const none = createMediaSession({ mediaSession: null, handlers: { play() {} } });
  assert.doesNotThrow(() => none.update(mediaSessionModel(library())));
});

test("the media keys drive Music Logic's transport there, and the Library's playback here", async () => {
  const done = [];
  let live = false, running = false, phase = "paused";
  const handlers = mediaSessionHandlers({
    isLive: () => live,
    getLive: () => ({
      session: { phase },
      transport: { playPause: () => done.push("live play"), pause: () => done.push("live pause"), stop: () => done.push("live stop") },
    }),
    audioAvailable: () => true,
    selection: { selected: {}, segment: { id: "b" }, choices: ["a", "b"] },
    playback: {
      running: () => running,
      looping: () => false,
      auditioning: () => false,
      playing: () => running,
      play: () => (done.push("play"), Promise.reject(Error("failed"))),
      pause: () => done.push("pause"),
      stop: () => done.push("stop"),
    },
    selectVariation: (id) => done.push("version " + id),
    adjacentVariation,
    onStatus: (text) => done.push("status " + text),
  });
  handlers.play();
  await Promise.resolve();
  running = true;
  handlers.play();
  handlers.pause();
  handlers.stop();
  handlers.previoustrack();
  handlers.nexttrack();
  live = true;
  handlers.play();
  phase = "playing";
  handlers.play();
  handlers.pause();
  handlers.stop();
  handlers.nexttrack();
  assert.deepEqual(done, [
    "play", "status failed", "pause", "stop", "version a", "version a",
    "live play", "live pause", "live stop",
  ]);
});
