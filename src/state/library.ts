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
// Signals for effects: `selectedCue` (the cue selected), `segmentNews` (a
// segment was opened: { cue, id }), `news`, which changes whenever the
// detail panel should be drawn again, and `paneNews`, which changes when the
// Versions pane's own view state does (its filter, search, open groups),
// `mixNews`, when what the mixer desk and timeline show changes (the takes,
// mutes, solos, a level becoming manual or the manual mix itself; not each
// move of a fader), and `syncNews`, when the game state changes. `solos`
// (the layers soloed) belongs to the segment open and empties with each one.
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
  catalog: PlayerCatalog; getPlayer: () => Player; resolve: ResolveChoice; impliedFor: ImpliedFor; takes: TakesFor; playback: Playback;
  makeAudio?: () => HTMLAudioElement; onStatus: (text: string) => void;
}) {
  let selected: LibraryCue,
    segment: PlayableSegment | null | undefined,
    variants: Takes = {},
    metadata: Promise<boolean> | null = null,
    draft: Draft,
    choices: ChoiceId[] = [],
    sharedQuery = "",
    sharedCache: { key: string; groups: ReturnType<typeof matchingCues> } = { key: "", groups: [] };
  const navHistory = createNavHistory(50);
  const expandedShared = new Set<ChoiceId>();
  const varFilter = emptyVariationFilter();
  const drafts = new Map<string, Draft>();
  const solos = new Set<number>();
  const selectedCue = signal<LibraryCue | undefined>(undefined),
    segmentNews = signal<{ cue: LibraryCue; id?: ChoiceId } | null>(null),
    news = signal(0),
    paneNews = signal(0),
    mixNews = signal(0),
    syncNews = signal(0);
  const onChange = () => news.value++;
  const onPaneChange = () => paneNews.value++;

  function getSharedCues() {
    if (!selected || !segment) return [];
    const key = `${selected.id}\0${segment.id}`;
    if (sharedCache.key !== key) {
      sharedCache = {
        key,
        groups: matchingCues(segment, catalog.cues, resolve, choices, catalog.nodes),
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
    selected = q;
    selectedCue.value = q;
    metadata = null;
    sharedQuery = "";
    expandedShared.clear();
    sharedCache = { key: "", groups: [] };
    resetVarFilter();
    choices = q.choices;
    if (recordHistory) {
      const varIdx = q.choices.indexOf(variation);
      navHistory.visit({
        cueId: q.id,
        segmentId: variation,
        cueName: q.name,
        number: varIdx >= 0 ? varIdx + 1 : 1,
        total: q.choices.length,
      });
    }
    setSegment(variation, { renderNow: !wasPlaying, from: catalog.baseline });
    if (catalog.audioAvailable && !segment && q.audio) {
      // A cue with only a recording: its segment once the duration is known.
      const audio = makeAudio(), path = q.audio;
      audio.preload = "metadata";
      metadata = new Promise((ready) => {
        audio.onerror = () => ready(false);
        audio.onloadedmetadata = () => {
          if (selected !== q || !Number.isFinite(audio.duration))
            return ready(false);
          const id = "file:" + q.audio;
          catalog.segments.set(id, directPart(id, path, audio.duration));
          choices = q.choices = [id];
          // The cue now plays a segment the shared-audio index has not seen.
          forgetCues(catalog.cues);
          setSegment(id);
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
    if (wasPlaying && (segment || metadata)) {
      playback.play(0).catch((e) => onStatus(e.message));
    } else if (wasPlaying) {
      onChange();
    }
  }

  function setSegment(id: ChoiceId | undefined, { renderNow = true, from = getPlayer().sync } = {}) {
    segment = id != null ? resolve(id) : null;
    expandedShared.clear();
    sharedQuery = "";
    sharedCache = { key: "", groups: [] };
    if (selected && id != null) {
      const varIdx = choices.indexOf(id);
      navHistory.updateCurrent({
        segmentId: id,
        number: varIdx >= 0 ? varIdx + 1 : 1,
        total: choices.length,
      });
    }
    // Opening an entry puts the game where it plays, so "… · Combat" starts
    // with combat set and its combat-only layers audible.
    const implied = id != null && impliedFor(id, from);
    const player = getPlayer();
    if (implied && JSON.stringify(implied) !== JSON.stringify(player.sync))
      player.gameSync(implied);
    playback.setPosition(0);
    solos.clear();
    segmentNews.value = { cue: selected, id };
    const key = JSON.stringify([selected.id, id]);
    draft = drafts.get(key) ?? {
      levels: {},
      takes: {},
      mutes: [],
      master: 0,
      custom: false,
    };
    drafts.set(key, draft);
    variants = takes(segment, draft);
    if (catalog.audioAvailable && segment) playback.cue?.();
    if (renderNow) onChange();
  }

  const currentMix = () => mixSettings(draft, draft.custom, solos);

  // The takes the mix and game state pick now; true (and news) when they
  // changed.
  function updateTakes() {
    const next = takes(segment ?? null, draft),
      changed = JSON.stringify(next) !== JSON.stringify(variants);
    variants = next;
    if (changed) mixChanged();
    return changed;
  }
  const mixChanged = () => void mixNews.value++;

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
    if (player.current)
      next = withParameterGlides({ ...player.sync, parameters: player.sync.parameters ?? {} },
        { ...next, parameters: next.parameters ?? {} }, player.settings, player.ctx.currentTime);
    player.gameSync(next);
    playback.applyMix(updateTakes());
    syncNews.value++;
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
    mixNews,
    syncNews,
    mix,
    currentMix,
    updateTakes,
    applyGameSync,
    resetGameState,
    segmentNews,
    news,
    paneNews,
    solos,
    get selected() {
      return selected;
    },
    get segment() {
      return segment;
    },
    get choices() {
      return choices;
    },
    get metadata() {
      return metadata;
    },
    get draft() {
      return draft;
    },
    get drafts() {
      return drafts;
    },
    get variants() {
      return variants;
    },
    get history() {
      return navHistory;
    },
    get sharedQuery() {
      return sharedQuery;
    },
    setSharedQuery(query: string) {
      if (sharedQuery === query) return;
      sharedQuery = query;
      onPaneChange();
    },
    get expandedShared() {
      return expandedShared;
    },
    // A group of other cues opened or closed in the Versions pane.
    setSharedExpanded(id: ChoiceId, open: boolean) {
      if (open === expandedShared.has(id)) return;
      if (open) expandedShared.add(id);
      else expandedShared.delete(id);
      onPaneChange();
    },
    get varFilter(): Readonly<VariationFilter> {
      return varFilter;
    },
    // The Versions pane's filter: some fields changed, or all cleared.
    setVarFilter(changes: Partial<VariationFilter>) {
      Object.assign(varFilter, changes);
      onPaneChange();
    },
    resetVarFilter() {
      resetVarFilter();
      onPaneChange();
    },
    getSharedCues,
    navigateHistory,
    choose,
    setSegment,
  };
}
