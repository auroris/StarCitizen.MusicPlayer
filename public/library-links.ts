export function libraryHash(cue, variation) {
  const params = new URLSearchParams({ song: cue.id });
  // A direct recording's synthetic segment only exists after metadata loads.
  if (variation != null && !(cue.audio && variation === "file:" + cue.audio))
    params.set("variation", variation);
  return "#" + params;
}

export function linkedSelection(hash, cues) {
  const params = new URLSearchParams(hash.slice(1));
  const id = params.get("song");
  if (!id) return null;
  const cue = cues.find(item => String(item.id) === id);
  if (!cue) return { message: "The linked song is unavailable in this library." };
  const requested = params.get("variation");
  const variation = cue.choices.find(choice => String(choice) === requested);
  return { cue, variation: variation ?? cue.choices[0],
    message: requested && variation == null ? "The linked variation is unavailable. Opened the song’s first variation." : "" };
}

// pushState leaves the running player's document and its selected File in place.
// The published paths use the snapshot’s variation order, even if the open build differs.
export function libraryLinks({ cues, defaultCue, select, reveal, status, routes = [] }) {
  let restoring = false;
  const index = () => history.state?.libraryIndex ?? 0;
  let last = index();

  const byCue = new Map(), byPath = new Map();
  for (const [slug, id, choices] of routes) {
    const cue = { id };
    for (const [i, variation] of (choices.length ? choices : [null]).entries()) {
      const path = "/song/" + slug + "/" + (i ? "v" + (i + 1) + "/" : "");
      const hash = libraryHash(cue, variation);
      byPath.set(path, hash);
      byCue.set(hash, path);
    }
  }
  const address = (cue, variation) => {
    const hash = libraryHash(cue, variation);
    return byCue.get(hash) ?? "/" + hash;
  };
  let handledUrl;
  function restore() {
    if (handledUrl === location.href) return;
    const target = location.hash || byPath.get(location.pathname) || "";
    const link = linkedSelection(target, cues);
    const cue = link?.cue ?? defaultCue;
    restoring = true;
    try {
      select(cue, link?.variation);
      if (link?.cue) reveal(cue);
      if (link?.message) status(link.message);
      if (!link || link.cue)
        history.replaceState({ ...history.state, libraryIndex: index() }, "",
          address(cue, link?.variation ?? cue.choices[0]));
      handledUrl = location.href;
    } finally { restoring = false; }
  }

  return {
    start() {
      window.addEventListener("popstate", restore);
      window.addEventListener("hashchange", restore);
      restore();
    },
    record(cue, variation) {
      const url = address(cue, variation);
      if (restoring || location.pathname + location.hash === url) return;
      last = index() + 1;
      history.pushState({ ...history.state, libraryIndex: last }, "", url);
      handledUrl = location.href;
    },
    controls() {
      return { canBack: index() > 0, canForward: index() < last,
        onBack: () => history.back(), onForward: () => history.forward() };
    },
  };
}
