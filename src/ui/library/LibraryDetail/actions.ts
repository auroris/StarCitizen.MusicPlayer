// The Library detail panel's actions, which the LibraryDetail component and
// the app call: seeking, the export of what plays, opening another version
// of the cue, and the Library's parts of the audio pump and the frame clock.
// It draws nothing; the components draw from the stores.
//
// `catalog` is the app's catalog object ({ media, nodes, … }, read at call
// time); `getPlayer()` the Library's player; `selection` and `playback` the
// Library's stores; `openDownload(options)` opens the export dialog;
// `impliedFor` the game state a segment plays in; `onStatus(text)` is the
// status line.
import type { ImpliedFor, PlayerCatalog, Playback, Selection } from "../../../../types/library-ui.d.ts";
import type { ChoiceId } from "../../../catalog/library.ts";
import type { Player } from "../../../audio/engine.ts";
import { authoredDb, peak as peakOf } from "../../../audio/engine.ts";
import { parameterValue, syncAt } from "../../../audio/wwise.ts";
import { availableTakes } from "../../../catalog/mix-state.ts";
import { selectionDownload } from "../../../export/library-download.ts";
import { deskModel } from "./MixDesk/model.ts";

export type MeterKey = number | "left" | "right";

export function createLibraryDetail({
  catalog,
  getPlayer,
  selection,
  playback,
  impliedFor,
  openDownload,
  onStatus,
}: {
  catalog: PlayerCatalog; getPlayer: () => Player | undefined; selection: Selection; playback: Playback; impliedFor: ImpliedFor;
  openDownload: (options: NonNullable<ReturnType<typeof selectionDownload>> | { name: string; path: string; channels?: number }) => void;
  onStatus: (text: string) => void;
}) {
  function downloadSelection() {
    const player = getPlayer();
    const options = player && selectionDownload({
      selection,
      media: catalog.media,
      nodes: catalog.nodes,
      player,
      mix: selection.currentMix(),
    });
    if (!options) return onStatus("Select a variation with audio to download.");
    openDownload(options);
  }

  async function changeVariation(id: ChoiceId | null | undefined) {
    if (id == null || !selection.segment || selection.segment.id === id) return;
    if (playback.playing()) {
      selection.setSegment(id);
      await playback.play(0);
    } else {
      playback.stop();
      selection.setSegment(id);
      onStatus("");
    }
  }

  // Entry point for every UI caller: plain click and key handlers have no catch.
  function selectVariation(id: ChoiceId | null | undefined) {
    return changeVariation(id).catch((err) => onStatus(err.message));
  }

  // The Library's part of the audio pump (audio/pump.ts): glides settle and
  // can switch takes, and the player is fed and its end noticed. Draws
  // nothing; answers whether anything moves, so the frame clock is woken.
  let lastTick: ReturnType<Playback["tick"]> = { voice: null, loop: null, active: false };
  function pump() {
    const player = getPlayer();
    const gliding = Boolean(player?.sync?.glides);
    if (gliding) {
      if (selection.segment && !playback.busy() && selection.updateTakes()) playback.applyMix(true);
      playback.settleGlides();
    }
    lastTick = playback.tick();
    return lastTick.active || gliding;
  }

  // The Library's part of the frame clock (ui/frame.ts): the components draw
  // what moves themselves; this answers whether anything still does (the
  // music plays, or a glide moves the game parameters and the levels).
  const moving = () => lastTick.active || Boolean(getPlayer()?.sync?.glides);

  // A meter's peak now: a layer's by its id, or the master's channels.
  function peak(key: MeterKey) {
    if (!lastTick.active) return 0;
    const player = getPlayer();
    if (!player) return 0;
    if (key === "left") return peakOf(player.stereo?.[0]);
    if (key === "right") return peakOf(player.stereo?.[1]);
    return peakOf(lastTick.voice?.meters?.get(key));
  }

  // A game parameter's value set, and where the music is as it glides there.
  function parameter(id: number) {
    const player = getPlayer();
    if (!player) return { value: 0, actual: 0 };
    const actual = syncAt(player.sync, player.ctx?.currentTime ?? 0);
    return { value: parameterValue(id, player.sync, player.settings), actual: parameterValue(id, actual, player.settings) };
  }

  // A layer's level as applied now, whether the listener set it, and to what.
  function layerLevel(id: number) {
    const segment = selection.segment!, track = segment.tracks.find((t) => t.id === id)!, draft = selection.draft;
    const player = getPlayer();
    return {
      db: player ? player.layerDb(segment, track, selection.variants[id], playback.elapsed(), selection.currentMix()) : authoredDb(id, catalog.nodes),
      manual: Object.hasOwn(draft.levels, id),
      setting: draft.levels[id] ?? authoredDb(id, catalog.nodes),
    };
  }

  // The mixer desk's strips for the segment open.
  const strips = () => {
    const tracks = selection.segment?.tracks ?? [];
    return deskModel(tracks.map((t) => t.id), selection.draft, selection.solos, selection.variants,
      (id) => authoredDb(id, catalog.nodes), (index) => availableTakes(tracks[index], catalog.media));
  };

  // The game state the open segment starts from: where the game plays it.
  const startingState = () =>
    (selection.segment && impliedFor(selection.segment.id, catalog.baseline)) || catalog.baseline;

  return {
    pump,
    startingState,
    parameter,
    layerLevel,
    strips,
    moving,
    peak,
    seek: (seconds: number) => playback.seek(seconds),
    download: downloadSelection,
    selectVariation,
  };
}
export type LibraryDetailActions = ReturnType<typeof createLibraryDetail>;
