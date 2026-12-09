// The two ways timing.js times, shared by Node and the browser: find()'s
// (discovery.js) and the kernel's.
export function ways({ xml, declaredNames, triggerEvents, referencedFiles, latin1, kernel }) {
  const MAYBE = /music|jukebox|soundtrack|piano|wwise(?:state|switch|rtpc)/i;
  function use(root, out, file) {
    for (const name of declaredNames(root)) out.names.push(name);
    for (const { trigger, event } of triggerEvents(root))
      if (/music|jukebox|soundtrack|piano|(?:^|_)mus_/i.test(JSON.stringify(trigger) + JSON.stringify(event))) out.triggers.push(file);
    for (const name of referencedFiles(root)) out.files.push(name);
  }
  return {
    script(files) {
      const out = { names: [], triggers: [], files: [] };
      for (const { name, bytes, selected } of files) {
        const text = latin1(bytes);
        if (!selected && !MAYBE.test(text)) continue;
        const musical = selected || /music|jukebox|soundtrack|piano/i.test(text);
        const named = /Wwise(?:State|Switch|Rtpc)/.test(text);
        if (!musical && !named) continue;
        let tree;
        try {
          tree = xml(bytes);
        } catch {
          continue;
        }
        use(tree, out, name);
      }
      return out;
    },
    kernel(files) {
      const out = { names: [], triggers: [], files: [] };
      for (const { name, bytes, selected } of files) {
        const found = kernel.scan(bytes, selected ? true : "found");
        if (!selected && !found.groups) continue;
        let tree = found.root();
        if (!tree)
          try {
            tree = xml(bytes);
          } catch {
            continue;
          }
        use(tree, out, name);
      }
      return out;
    },
  };
}

