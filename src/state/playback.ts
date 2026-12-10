import type { Player } from "../audio/engine.ts";
import type { Mix } from "../../types/player.d.ts";
import type { PlaybackState } from "../../types/library-ui.d.ts";
import { batch, signal } from "@preact/signals-core";
import { localRecordingReader, recordingBlob } from "../audio/recording-source.ts";
// The playback store, the Library's playback: the transport over the Library's Player (segments and
// loops) and an Audio element for auditioning a raw recording. Owns the
// position, the loading flag, the audition and the run counter that drops
// stale async continuations; the selection is read through getSelection().
// All playback state getters read signals, so components and effects
// subscribing to running(), playing(), looping(), auditioning(), busy(),
// duration() or storedPosition() update automatically.
//
// Audio is decoded for the track selected and no other. Selecting one calls
// off whatever was being decoded; once the listener has rested on it for a
// moment (CUE_DELAY) its opening is decoded, so that Play starts at once, and
// Play decodes the rest while it sounds.
import { TransportPosition } from "../audio/transport.ts";

export const CUE_DELAY = 250; // ms on a track before its opening is decoded

// Where a looping voice is, `age` seconds after it started: once past the
// loop end it wraps within [loopStart, loopEnd).
export function loopPlayhead(age: number, loopStart: number, loopEnd: number) {
  const span = loopEnd - loopStart;
  return age < loopEnd || !(span > 0)
    ? age
    : loopStart + ((age - loopEnd) % span);
}

export function createPlayback({
  getPlayer,
  getSelection,
  mix,
  makeAudio = (url) => new Audio(url),
  onStatus,
  setTimeout = (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout = (id) => globalThis.clearTimeout(id),
}: {
  getPlayer: () => Player | undefined; getSelection: () => PlaybackState; mix: () => Mix;
  makeAudio?: (url: string) => HTMLAudioElement; onStatus: (text: string) => void;
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof globalThis.setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof globalThis.setTimeout> | undefined) => void;
}) {
  const cursor = new TransportPosition();
  const busy = signal(false),
    audition = signal<HTMLAudioElement | null>(null),
    auditionMeta = signal(0),
    storedPos = signal(0),
    voice = signal(0);
  let auditionUrl: string | null = null,
    activeRun = 0,
    cueTimer: ReturnType<typeof globalThis.setTimeout> | undefined;

  const setCursor = (at: number) => {
    cursor.position = at;
    storedPos.value = at;
  };

  const looping = () => {
    void voice.value;
    return Boolean(getPlayer()?.loopVoice);
  };
  const auditioning = () => Boolean(audition.value);
  const playing = () => {
    void voice.value;
    return Boolean(getPlayer()?.current || busy.value);
  };
  const running = () => looping() || auditioning() || playing();

  function elapsed() {
    void voice.value;
    const player = getPlayer();
    return cursor.elapsed(player?.current, player?.ctx?.currentTime);
  }

  function position() {
    const el = audition.peek();
    return el ? el.currentTime : elapsed();
  }

  function duration() {
    const el = audition.value;
    if (el) {
      void auditionMeta.value;
      return Number.isFinite(el.duration) ? el.duration : 0;
    }
    void voice.value;
    const { segment } = getSelection();
    return getPlayer()?.loopVoice?.duration ?? (segment?.durationMs || 0) / 1000;
  }

  // The playhead the transport shows: wraps inside a looping voice.
  function playhead() {
    const player = getPlayer(),
      loop = player?.loopVoice;
    if (!loop || !player?.ctx) return position();
    const { loopStart, loopEnd } = loop.sources[0];
    return loopPlayhead(player.ctx.currentTime - loop.start, loopStart, loopEnd);
  }

  function releaseAuditionUrl() {
    if (auditionUrl) URL.revokeObjectURL(auditionUrl);
    auditionUrl = null;
  }

  function stop(keepCue = false) {
    activeRun++;
    const player = getPlayer();
    const hadVoice = Boolean(player?.current || player?.loopVoice);
    player?.stop(keepCue);
    batch(() => {
      setCursor(0);
      busy.value = false;
      const el = audition.peek();
      if (el) {
        el.pause();
        releaseAuditionUrl();
        audition.value = null;
      }
      if (hadVoice) voice.value++;
    });
    onStatus("Stopped");
  }

  // The selection changed: what was being decoded for the old one stops and
  // is dropped at once; the new one's opening follows after CUE_DELAY unless
  // it is playing by then (Play decodes for itself).
  function cue() {
    clearTimeout(cueTimer);
    getPlayer()?.uncue?.();
    cueTimer = setTimeout(() => {
      cueTimer = undefined;
      const { segment, variants } = getSelection();
      if (!segment || running()) return;
      try {
        getPlayer()?.cue?.(segment, variants, cursor.position);
      } catch {} // a selection without audio says so when played
    }, CUE_DELAY);
  }

  // Stops and lets go of the selection's audio (the Library is left).
  function rest() {
    stop(true);
    clearTimeout(cueTimer);
    cueTimer = undefined;
    getPlayer()?.uncue?.();
  }

  async function listen(path: string) {
    rest();
    const run = activeRun;
    let url = "/data/" + path;
    if (localRecordingReader) {
      const blob = await recordingBlob(path);
      if (run !== activeRun) return;
      auditionUrl = url = URL.createObjectURL(blob);
    }
    const el = makeAudio(url);
    el.onloadedmetadata = () => {
      if (run === activeRun) auditionMeta.value++;
    };
    el.onended = () => {
      if (run === activeRun) {
        releaseAuditionUrl();
        audition.value = null;
        onStatus("Playback finished");
      }
    };
    audition.value = el;
    try {
      await el.play();
    } catch (error) {
      if (run !== activeRun) return;
      releaseAuditionUrl();
      audition.value = null;
      throw error;
    }
    if (run === activeRun) {
      onStatus("Auditioning recording");
    }
  }

  async function play(at = cursor.position) {
    stop(true);
    clearTimeout(cueTimer);
    cueTimer = undefined;
    const run = activeRun;
    batch(() => {
      setCursor(at);
      busy.value = true;
    });
    onStatus("Loading layers…");
    try {
      const before = getSelection();
      if (!before.segment && before.metadata) {
        const ready = await before.metadata;
        if (run !== activeRun) return;
        if (!ready) throw Error("Recording metadata unavailable");
      }
      // Read again: the recording's metadata may have just set the segment.
      const { segment, variants } = getSelection();
      const player = getPlayer();
      if (!segment || !player) return;
      if (at >= segment.durationMs / 1000) at = 0;
      await player.play(segment, variants, at, mix());
      if (run === activeRun) {
        player.mix(mix());
        onStatus("Playing");
      }
    } finally {
      if (run === activeRun) {
        batch(() => {
          voice.value++;
          busy.value = false;
        });
      }
    }
  }

  function pause() {
    const at = elapsed();
    batch(() => {
      stop();
      setCursor(at);
    });
    onStatus("Paused");
  }

  // Loops and auditions stop; segments pause; otherwise play.
  function toggle() {
    return looping() || auditioning() ? stop() : playing() ? pause() : play();
  }

  async function loop(id: number) {
    rest();
    const run = activeRun;
    busy.value = true;
    try {
      const player = getPlayer();
      if (!player) return;
      await player.loop(id, mix());
    } finally {
      if (run === activeRun) {
        batch(() => {
          voice.value++;
          busy.value = false;
        });
      }
    }
    if (run !== activeRun) return;
    onStatus("Looping " + id);
  }

  // The mix changed; `changed` says the takes did. A segment playing (or
  // loading) restarts where it is on new takes; otherwise the mix is applied
  // in place. True when the takes changed.
  function applyMix(changed: boolean) {
    if (changed && playing()) {
      play(elapsed()).catch((e) => onStatus(e.message));
      return true;
    }
    if (changed) cue();
    getPlayer()?.mix(mix());
    return changed;
  }

  // An audition moves within its recording; otherwise the position moves and
  // a playing segment restarts there.
  function seek(seconds: number) {
    const el = audition.peek();
    if (el) {
      if (Number.isFinite(el.duration))
        el.currentTime = Math.min(el.duration, Math.max(0, seconds));
      return;
    }
    const next = cursor.seek(seconds, playing(), play);
    storedPos.value = cursor.position;
    next?.catch((e) => onStatus(e.message));
  }

  // The player's segment ran out (Player.onEnded): the position resets.
  function ended() {
    batch(() => {
      setCursor(0);
      voice.value++;
    });
    onStatus("Playback finished");
  }

  // Advances the player (it calls ended() when the segment runs out).
  function tick() {
    const player = getPlayer();
    if (!player) return { voice: null, loop: null, active: Boolean(audition.peek()) };
    player.tick();
    const current = player.current;
    const loopVoice = player.loopVoice;
    return { voice: current, loop: loopVoice, active: Boolean(current || loopVoice || audition.peek()) };
  }

  // Drops the parameter glides once all have ended, unless a segment loads.
  function settleGlides() {
    const player = getPlayer();
    if (!player?.ctx) return;
    if (Object.values(player.sync.glides ?? {}).every((g) => g.end <= player.ctx.currentTime) && !busy.peek())
      delete player.sync.glides;
  }

  return {
    running,
    playing,
    looping,
    auditioning,
    busy: () => busy.value,
    elapsed,
    position,
    storedPosition: () => storedPos.value,
    setPosition(at: number) {
      setCursor(at);
    },
    duration,
    playhead,
    stop: () => stop(),
    cue,
    rest,
    listen,
    play,
    pause,
    toggle,
    loop,
    applyMix,
    seek,
    tick,
    ended,
    settleGlides,
  };
}
