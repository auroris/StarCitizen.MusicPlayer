import type { Player } from "../audio/engine.ts";
import type { Mix } from "../../types/player.d.ts";
import type { PlaybackState } from "../../types/library-ui.d.ts";
import { signal } from "@preact/signals-core";
import { localRecordingReader, recordingBlob } from "../audio/recording-source.ts";
// The playback store, the Library's playback: the transport over the Library's Player (segments and
// loops) and an Audio element for auditioning a raw recording. Owns the
// position, the loading flag, the audition and the run counter that drops
// stale async continuations; the selection is read through getSelection().
// `news` changes whenever what the transport shows may have changed (playing,
// loading, pausing, stopping, a position reset), so an effect can redraw.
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
  getPlayer: () => Player; getSelection: () => PlaybackState; mix: () => Mix;
  makeAudio?: (url: string) => HTMLAudioElement; onStatus: (text: string) => void;
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof globalThis.setTimeout>;
  clearTimeout?: (timer: ReturnType<typeof globalThis.setTimeout> | undefined) => void;
}) {
  const cursor = new TransportPosition();
  const news = signal(0);
  const onChange = () => news.value++;
  let busy = false,
    audition: HTMLAudioElement | null = null,
    auditionUrl: string | null = null,
    activeRun = 0,
    cueTimer: ReturnType<typeof globalThis.setTimeout> | undefined;

  const looping = () => Boolean(getPlayer()?.loopVoice);
  const auditioning = () => Boolean(audition);
  const playing = () => Boolean(getPlayer()?.current || busy);
  const running = () => {
    const player = getPlayer();
    return Boolean(player?.current || player?.loopVoice || audition || busy);
  };

  function elapsed() {
    const player = getPlayer();
    return cursor.elapsed(player.current, player.ctx?.currentTime);
  }

  function position() {
    return audition ? audition.currentTime : elapsed();
  }

  function duration() {
    if (audition) return Number.isFinite(audition.duration) ? audition.duration : 0;
    const { segment } = getSelection();
    return getPlayer().loopVoice?.duration ?? (segment?.durationMs || 0) / 1000;
  }

  // The playhead the transport shows: wraps inside a looping voice.
  function playhead() {
    const player = getPlayer(),
      loop = player.loopVoice;
    if (!loop) return position();
    const { loopStart, loopEnd } = loop.sources[0];
    return loopPlayhead(player.ctx.currentTime - loop.start, loopStart, loopEnd);
  }

  function releaseAuditionUrl() {
    if (auditionUrl) URL.revokeObjectURL(auditionUrl);
    auditionUrl = null;
  }

  function stop() {
    cursor.position = 0;
    busy = false;
    activeRun++;
    getPlayer()?.stop();
    if (audition) {
      audition.pause();
      releaseAuditionUrl();
      audition = null;
    }
    onStatus("Stopped");
    if (getSelection().selected) onChange();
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
        getPlayer().cue?.(segment, variants, cursor.position);
      } catch {} // a selection without audio says so when played
    }, CUE_DELAY);
  }

  // Stops and lets go of the selection's audio (the Library is left).
  function rest() {
    stop();
    clearTimeout(cueTimer);
    cueTimer = undefined;
    getPlayer()?.uncue?.();
  }

  async function listen(path: string) {
    stop();
    const run = activeRun;
    let url = "/data/" + path;
    if (localRecordingReader) {
      const blob = await recordingBlob(path);
      if (run !== activeRun) return;
      auditionUrl = url = URL.createObjectURL(blob);
    }
    audition = makeAudio(url);
    audition.onloadedmetadata = () => {
      if (run === activeRun) onChange();
    };
    audition.onended = () => {
      if (run === activeRun) {
        releaseAuditionUrl();
        audition = null;
        onStatus("Playback finished");
        onChange();
      }
    };
    try {
      await audition.play();
    } catch (error) {
      if (run !== activeRun) return;
      releaseAuditionUrl();
      audition = null;
      onChange();
      throw error;
    }
    if (run === activeRun) {
      onChange();
      onStatus("Auditioning recording");
    }
  }

  async function play(at = cursor.position) {
    stop();
    clearTimeout(cueTimer);
    cueTimer = undefined;
    cursor.position = at;
    busy = true;
    const run = activeRun;
    onStatus("Loading layers…");
    onChange();
    try {
      const before = getSelection();
      if (!before.segment && before.metadata) {
        const ready = await before.metadata;
        if (run !== activeRun) return;
        if (!ready) throw Error("Recording metadata unavailable");
      }
      // Read again: the recording's metadata may have just set the segment.
      const { segment, variants } = getSelection();
      if (!segment) return;
      if (at >= segment.durationMs / 1000) at = 0;
      await getPlayer().play(segment, variants, at, mix());
      if (run === activeRun) {
        getPlayer().mix(mix());
        onStatus("Playing");
      }
    } finally {
      if (run === activeRun) {
        busy = false;
        onChange();
      }
    }
  }

  function pause() {
    const at = elapsed();
    stop();
    cursor.position = at;
    onChange();
    onStatus("Paused");
  }

  // Loops and auditions stop; segments pause; otherwise play.
  function toggle() {
    return looping() || auditioning() ? stop() : playing() ? pause() : play();
  }

  async function loop(id: number) {
    stop();
    const run = activeRun;
    busy = true;
    onChange();
    try {
      await getPlayer().loop(id, mix());
    } finally {
      if (run === activeRun) {
        busy = false;
        onChange();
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
    getPlayer().mix(mix());
    return changed;
  }

  // An audition moves within its recording; otherwise the position moves and
  // a playing segment restarts there.
  function seek(seconds: number) {
    if (audition) {
      if (Number.isFinite(audition.duration))
        audition.currentTime = Math.min(audition.duration, Math.max(0, seconds));
      return;
    }
    cursor.seek(seconds, playing(), play)?.catch((e) => onStatus(e.message));
  }

  // The player's segment ran out (Player.onEnded): the position resets.
  function ended() {
    cursor.position = 0;
    onChange();
    onStatus("Playback finished");
  }

  // Advances the player (it calls ended() when the segment runs out).
  function tick() {
    const player = getPlayer();
    player.tick();
    const voice = player.current;
    const loopVoice = player.loopVoice;
    return { voice, loop: loopVoice, active: Boolean(voice || loopVoice || audition) };
  }

  // Drops the parameter glides once all have ended, unless a segment loads.
  function settleGlides() {
    const player = getPlayer();
    if (Object.values(player.sync.glides ?? {}).every((g) => g.end <= player.ctx.currentTime) && !busy)
      delete player.sync.glides;
  }

  return {
    news,
    running,
    playing,
    looping,
    auditioning,
    busy: () => busy,
    elapsed,
    position,
    storedPosition: () => cursor.position,
    setPosition(at: number) {
      cursor.position = at;
    },
    duration,
    playhead,
    stop,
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
