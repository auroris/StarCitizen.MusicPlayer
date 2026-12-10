import type { PlayerCatalog, TakesFor, ResolveChoice, ImpliedFor, Playback } from "../../types/library-ui.d.ts";
import type { LibraryCue, ChoiceId } from "../catalog/library.ts";
import type { Player } from "../audio/engine.ts";
import type { PlayableSegment, Takes, Draft } from "../../types/player.d.ts";
import { batch, signal } from "@preact/signals-core";
import type { GameSync } from "../audio/wwise.ts";
import { withParameterGlides } from "../audio/wwise.ts";
import { mixSettings, setLevel, toggleMute, toggleSolo, setTake, resetDraft } from "../catalog/mix-state.ts";
import { localRecordingReader, recordingBlob } from "../audio/recording-source.ts";
// The library store, the Library's selection: the cue, its choices and the segment open, the
// per-[cue, segment] mix drafts, the takes playing, the cue/version history,
// and the view state that resets with them (Versions filter and search,
// shared-cue groups). `catalog` is a live view
// { cues, nodes, segments, baseline, audioAvailable }; resolve/impliedFor/
// takes are the Library's lookups bound to the catalog.
//
// Signals back each state getter directly (`selected`, `segment`, `choices`,
// `draft`, `solos`, `variants`, `sync`, `varFilter`, `sharedQuery`,
// `expandedShared`), so components and effects subscribe to only what they
// read. Structural mix edits (a level becoming manual, mutes, solos, takes,
// reset — not subsequent moves of a fader) update `draft`/`solos`; game state
// changes update `sync`. `selectedCue` and `segmentNews` ({ cue, id }) remain
// exposed as signals for the track list and URL history. `solos` belongs to
// the segment open and empties with each one.
//
// Mix edits (`mix`) and game state changes (`applyGameSync`) are actions here;
// `currentMix()` is the mix the player applies.
import type { VariationFilter } from "../catalog/variation-state.ts";
import { createNavHistory, emptyVariationFilter } from "../catalog/variation-state.ts";
import { forgetCues, matchingCues } from "../catalog/other-cues.ts";
import { directPart } from "../catalog/library-resolve.ts";

export function createLibrary({
  catalog,
  getPlayer,
  resolve,
  impliedFor,
  takes,
  playback,
  makeAudio = () => new Audio(),
  onStatus,
}: {
  catalog: PlayerCatalog; getPlayer: () => Player | undefined; resolve: ResolveChoice; impliedFor: ImpliedFor; takes: TakesFor; playback: Playback;
  makeAudio?: () => HTMLAudioElement; onStatus: (text: string) => void;
}) {
  let metadata: Promise<boolean> | null = null,
    draft: Draft,
    sharedCache: { key: string; groups: ReturnType<typeof matchingCues> } = { key: "", groups: [] };
  const navHistory = createNavHistory(50);
  const expandedShared = new Set<ChoiceId>();
  const varFilter = emptyVariationFilter();
  const drafts = new Map<string, Draft>();
  const solos = new Set<number>();
  const selectedCue = signal<LibraryCue | undefined>(undefined),
    segmentSig = signal<PlayableSegment | null | undefined>(undefined),
    choicesSig = signal<ChoiceId[]>([]),
    variantsSig = signal<Takes>({}),
    segmentNews = signal<{ cue: LibraryCue; id?: ChoiceId } | null>(null),
    mixSig = signal(0),
    syncSig = signal<GameSync | undefined>(undefined),
    sharedQuerySig = signal(""),
    expandedSig = signal(0),
    varFilterSig = signal(0);

  function getSharedCues() {
    const selected = selectedCue.value, segment = segmentSig.value;
    if (!selected || !segment) return [];
    const key = `${selected.id}\0${segment.id}`;
    if (sharedCache.key !== key) {
      sharedCache = {
        key,
        groups: matchingCues(segment, catalog.cues, resolve, choicesSig.peek(), catalog.nodes),
      };
    }
    return sharedCache.groups;
  }

  function navigateHistory(dir: number) {
    const entry = dir < 0 ? navHistory.back() : navHistory.forward();
    if (!entry) return;
    const target = catalog.cues.find((q) => q.id === entry.cueId);
    if (!target) return;
    const varId = target.choices.includes(entry.segmentId)
      ? entry.segmentId
      : target.choices[0];
    choose(target, varId, { recordHistory: false });
  }

  function resetVarFilter() {
    Object.assign(varFilter, emptyVariationFilter());
  }

  function choose(
    q: LibraryCue,
    variation = q.choices[0],
    { recordHistory = true, autoPlay = true } = {},
  ) {
    const wasPlaying = Boolean(
      autoPlay && catalog.audioAvailable && playback.running(),
    );
    playback.stop();
    batch(() => {
      selectedCue.value = q;
      metadata = null;
      sharedQuerySig.value = "";
      if (expandedShared.size) {
        expandedShared.clear();
        expandedSig.value++;
      }
      sharedCache = { key: "", groups: [] };
      resetVarFilter();
      varFilterSig.value++;
      choicesSig.value = q.choices;
      if (recordHistory) navHistory.visit({ cueId: q.id, segmentId: variation });
      setSegment(variation, { from: catalog.baseline });
    });
    if (catalog.audioAvailable && !segmentSig.peek() && q.audio) {
      // A cue with only a recording: its segment once the duration is known.
      const audio = makeAudio(), path = q.audio;
      audio.preload = "metadata";
      metadata = new Promise((ready) => {
        audio.onerror = () => ready(false);
        audio.onloadedmetadata = () => {
          if (selectedCue.peek() !== q || !Number.isFinite(audio.duration))
            return ready(false);
          const id = "file:" + q.audio;
          catalog.segments.set(id, directPart(id, path, audio.duration));
          batch(() => {
            q.choices = [id];
            choicesSig.value = q.choices;
            // The cue now plays a segment the shared-audio index has not seen.
            forgetCues(catalog.cues);
            setSegment(id);
          });
          ready(true);
        };
      });
      if (localRecordingReader) {
        recordingBlob(q.audio).then(blob => {
          const url = URL.createObjectURL(blob);
          audio.addEventListener("loadedmetadata", () => URL.revokeObjectURL(url), { once: true });
          audio.addEventListener("error", () => URL.revokeObjectURL(url), { once: true });
          audio.src = url;
        }).catch(() => audio.dispatchEvent(new Event("error")));
      } else audio.src = "/data/" + q.audio;
    }
    onStatus("");
    if (wasPlaying && (segmentSig.peek() || metadata)) {
      playback.play(0).catch((e) => onStatus(e.message));
    }
  }

  function setSegment(id: ChoiceId | undefined, { from = getPlayer()?.sync ?? catalog.baseline } = {}) {
    const selected = selectedCue.peek();
    const resolved = id != null ? resolve(id) : null;
    batch(() => {
      segmentSig.value = resolved;
      if (expandedShared.size) {
        expandedShared.clear();
        expandedSig.value++;
      }
      sharedQuerySig.value = "";
      sharedCache = { key: "", groups: [] };
      if (selected && id != null) navHistory.updateCurrent(id);
      // Opening an entry puts the game where it plays, so "… · Combat" starts
      // with combat set and its combat-only layers audible.
      const implied = id != null && impliedFor(id, from);
      const player = getPlayer();
      if (player && implied && JSON.stringify(implied) !== JSON.stringify(player.sync)) {
        player.gameSync(implied);
        syncSig.value = player.sync;
      }
      playback.setPosition(0);
      solos.clear();
      if (selected) segmentNews.value = { cue: selected, id };
      const key = JSON.stringify([selected?.id, id]);
      draft = drafts.get(key) ?? {
        levels: {},
        takes: {},
        mutes: [],
        master: 0,
        custom: false,
      };
      drafts.set(key, draft);
      mixSig.value++;
      variantsSig.value = takes(resolved, draft);
    });
    if (catalog.audioAvailable && resolved) playback.cue?.();
  }

  const currentMix = () => mixSettings(draft, draft.custom, solos);

  // The takes the mix and game state pick now; true (and news) when they
  // changed.
  function updateTakes() {
    const next = takes(segmentSig.peek() ?? null, draft),
      changed = JSON.stringify(next) !== JSON.stringify(variantsSig.peek());
    if (changed) {
      batch(() => {
        variantsSig.value = next;
        mixChanged();
      });
    }
    return changed;
  }
  const mixChanged = () => void mixSig.value++;

  // An edit of the mix: the first one makes it the listener's (manual).
  // Answers whether it did.
  function editMix(edit: () => void, changesTake = false) {
    const entering = !draft.custom;
    if (entering) draft.custom = true;
    edit();
    playback.applyMix((entering || changesTake) && updateTakes());
    if (entering) mixChanged();
    return entering;
  }

  // Each edit's news is told once, when it is done.
  const mix = {
    // A fader moved: `id` is a layer's, null the master's.
    level: (id: number | null, db: number) => batch(() => {
      const manual = id !== null && Object.hasOwn(draft.levels, id);
      editMix(() => setLevel(draft, id, db));
      if (id !== null && !manual) mixChanged();
    }),
    // A layer's gain back under the game's control (null: the master at
    // 0 dB). Without other edits, the mix is the game's again.
    release: (id: number | null) => batch(() => {
      setLevel(draft, id, undefined);
      draft.custom = Boolean(Object.keys(draft.levels).length || Object.keys(draft.takes).length ||
        draft.master || draft.mutes.length || solos.size);
      playback.applyMix(false);
      mixChanged();
    }),
    mute: (id: number) => batch(() => {
      editMix(() => toggleMute(draft, id));
      mixChanged();
    }),
    solo: (id: number) => batch(() => {
      editMix(() => toggleSolo(solos, id));
      mixChanged();
    }),
    take: (id: number, take: number) => batch(() => {
      editMix(() => setTake(draft, id, take), true);
      mixChanged();
    }),
  };

  // The listener moved a state or game parameter. Playing layers follow it
  // (parameters glide as the game's would); a switch track that lands on
  // another take restarts what plays on it.
  function applyGameSync(next: GameSync) {
    const player = getPlayer();
    if (!player) return;
    if (player.current)
      next = withParameterGlides({ ...player.sync, parameters: player.sync.parameters ?? {} },
        { ...next, parameters: next.parameters ?? {} }, player.settings, player.ctx.currentTime);
    batch(() => {
      player.gameSync(next);
      playback.applyMix(updateTakes());
      syncSig.value = next;
    });
  }

  // Back to `start` and the original mix.
  function resetGameState(start: GameSync) {
    batch(() => {
      resetDraft(draft);
      solos.clear();
      mixChanged();
      applyGameSync(start);
    });
  }

  return {
    selectedCue,
    mix,
    currentMix,
    updateTakes,
    applyGameSync,
    resetGameState,
    segmentNews,
    get solos() {
      void mixSig.value;
      return solos;
    },
    get sync() {
      return syncSig.value ?? getPlayer()?.sync;
    },
    get selected() {
      return selectedCue.value;
    },
    get segment() {
      return segmentSig.value;
    },
    get choices() {
      return choicesSig.value;
    },
    get metadata() {
      return metadata;
    },
    get draft() {
      void mixSig.value;
      return draft;
    },
    get drafts() {
      return drafts;
    },
    get variants() {
      return variantsSig.value;
    },
    get history() {
      return navHistory;
    },
    get sharedQuery() {
      return sharedQuerySig.value;
    },
    setSharedQuery(query: string) {
      sharedQuerySig.value = query;
    },
    get expandedShared() {
      void expandedSig.value;
      return expandedShared;
    },
    // A group of other cues opened or closed in the Versions pane.
    setSharedExpanded(id: ChoiceId, open: boolean) {
      if (open === expandedShared.has(id)) return;
      if (open) expandedShared.add(id);
      else expandedShared.delete(id);
      expandedSig.value++;
    },
    get varFilter(): Readonly<VariationFilter> {
      void varFilterSig.value;
      return varFilter;
    },
    // The Versions pane's filter: some fields changed, or all cleared.
    setVarFilter(changes: Partial<VariationFilter>) {
      Object.assign(varFilter, changes);
      varFilterSig.value++;
    },
    resetVarFilter() {
      resetVarFilter();
      varFilterSig.value++;
    },
    getSharedCues,
    navigateHistory,
    choose,
    setSegment,
  };
}
