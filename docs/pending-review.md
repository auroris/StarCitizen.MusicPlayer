# Pending review

Decisions made while no real `Data.p4k` was at hand to check their results. Each entry says what changed, when the result can differ from before, and how to settle it with an archive. Remove an entry once it is settled.

## Reading the game's other soundbanks: keep skipping, or always read them

**Status:** undecided. The code currently skips them where it can. Written 2026-12-08, against commit `2ffd75e` as "before".

**Checked 2026-12-09** on LIVE 4.10.201.48085 and PTU 5.0.204.12554: neither index read any other soundbank (`otherBanks.read` 0, `soughtFor` empty), and `--index-only` wrote byte-for-byte the file `2ffd75e` writes for each. Keeping the skip changes nothing for these builds; the decision is still the maintainer's.

### What changed

A music object's recording is either a `.wem` file of its own or sits inside a soundbank.

- **Before:** the index read every soundbank in the archive, in path order, to list the recordings each one holds. A recording with no `.wem` file was then taken from whichever bank held it (the last in path order, if several did).
- **Now:** the index reads the music soundbanks first. It reads the others only when some recording the music plays is still to be found in one: no `.wem` file has its id, and its source is neither a source plug-in nor streamed. When it does read them, the result is exactly what it was before.

A source says which it is in the bank itself: the plug-in id's low nibble is 2 for a source plug-in (Wwise Silence, Sine), which has no recording at all, and the StreamType byte after it is 2 for a streamed source, whose recording is a `.wem` file alone (`STREAMED` in `extractor/bank-layout.js`; 0 is "in a bank", 1 is "prefetch", both of which are still looked for).

The saving is every read of every non-music soundbank: most of the game's banks, read for nothing else.

### When the result differs

Only one case was found, by reasoning and by an independent review that fuzzed old against new:

> A recording with **no `.wem` file**, whose source is **streamed or a plug-in**, and which **a non-music soundbank holds**.

Before, that recording was found in the bank and played. Now it is not looked for, and its clips are silent. For a streamed source this is a contradiction in the game's own data (the source says its audio is a file, the file is missing, and a copy sits in a bank), so it may never occur. That is the part that cannot be judged without an archive.

Two smaller differences follow from the same rule, whenever the other banks are skipped:

- A non-music soundbank that cannot be read or parsed no longer fails the index, because it is never opened.
- If such a recording sits both in a music bank and in a later-named other bank, the music bank's copy is now the one indexed. It is the same audio at a different offset.

### What the published snapshots say

Both snapshots in `snapshots/` were made by the old rule, with every bank read:

- **No recording came from a bank at all.** All 1,686 (LIVE 4.10.201.48085) and 1,720 (PTU 5.0.203.55743) are `.wem` files.
- **Three ids the music plays have no recording, the same three in both builds**, and reading every bank did not find them either:
  - `1035155840` and `185175987` are source plug-ins: both ids are `CAkFxCustom` objects in `MUS_Music_Global` with a 3,600-second duration, which only Wwise Silence and Sine carry.
  - `512346484` is played by sound `548227896` in `Game_Global`. Nothing in the snapshot says what its source is.

So for those two builds the new rule should give the same catalog either way. What they leave open is whether the pass still runs: the two plug-ins no longer trigger it, and `512346484` triggers it only if its source is bank-held or prefetch. If it does, every index still reads every bank and the change saves nothing there.

### How to settle it with an archive

1. **See whether the pass ran, and why.** Index with the profile on and read the `otherBanks` note in the `Index profile:` line (see [Profiling the index](developing.md#profiling-the-index)):

   ```powershell
   $env:SC_MUSIC_PROFILE = "1"; npm run extract -- --install "<folder containing Data.p4k>" --index-only --output after.json
   ```

   `"read": 0` means the other banks were skipped. Otherwise `soughtFor` lists up to eight recordings that sent the index through them. (`--output` must name a file that does not exist yet.)

2. **Compare the result with the old indexer.** From a checkout of the commit before this change (`2ffd75e`):

   ```powershell
   npm run extract -- --install "<folder containing Data.p4k>" --index-only --output before.json
   ```

   Then, with both files in one folder:

   ```powershell
   (Get-FileHash before.json).Hash -eq (Get-FileHash after.json).Hash
   ```

   `True` means the catalogs are byte for byte the same and the rule changed nothing for that build. On two made-up archives they were. If `False`, this says what differs:

   ```powershell
   node -e "const a=require('./before.json'),b=require('./after.json');const lost=Object.keys(a.media).filter(k=>!(k in b.media)),gained=Object.keys(b.media).filter(k=>!(k in a.media)),moved=Object.keys(a.entries).filter(k=>JSON.stringify(a.entries[k])!==JSON.stringify(b.entries[k]));console.log({lost,gained,moved:moved.length})"
   ```

   `lost` are recordings only the old rule found, which is the case above. `moved` are recordings indexed at another offset.

3. **Check more than one build** if you can (LIVE and PTU): the rule matters only for data the two snapshots do not contain.

### The choices

| Choice | Result | Cost |
| --- | --- | --- |
| **Keep skipping** (as the code is) | Same as before unless the case above exists in a build. | None. The other banks are read only for a bank-held or prefetch recording with no `.wem` file. |
| **Read them whenever any recording has no `.wem` file** | Exactly as before, always. | The pass runs whenever such an id exists. With the three ids above it would run on every index of both snapshot builds, which gives the whole saving back. |
| **Skip only for plug-ins; still look for streamed ones** | As before except for plug-in ids, which have no recording by definition. | The pass runs if any streamed source lacks its `.wem` file. Whether that is "always" depends on what `512346484` is. |

What the pass costs when it runs: in the web player about 0.4 ms for each bank plus about 1.5 ms per megabyte, and far more if the banks are stored encrypted, since decryption there runs in script at about 100 MB/s. On a made-up archive with 800 other banks of 100 KB the old indexer spent about 0.8 s on it in Chromium. In the desktop app, reading every bank was about a second of a real index, going by the progress bar's stage weights (`public/index-progress.js`). How many banks a real archive holds, and how large and how packed they are, is not known here: the profile's `index` note counts them.

### Where it lives

- `extractor/catalog.js`: the `sought` filter and the comment above it. The second choice is that filter reduced to `!wem.has(id)`.
- `extractor/bank-blocks.js` `source()`: reports each source as bank-held or not through `Reader.onSource`. The third choice needs it to tell plug-in from streamed.
- `extractor/bank-layout.js`: `STREAMED`.
- `test/bank-scan.test.js` pins the current rule, case by case. Changing the rule means changing those expectations.

## Also worth a look in the same comparison

Two other deliberate differences from the old indexer. Neither changes a catalog built from a healthy archive, so the hash comparison above covers them:

- **A read failure deep inside a recording is no longer seen.** The index reads a recording's head and stops once it knows what the recording is, where it used to read the whole file. A failure in the part that is read still fails the index.
- **One skip reason reads differently.** A recording whose `fmt ` chunk is cut off at the very end of the file was skipped with Node's own range error; it is now skipped as "Unsupported Wwise recording format".

And one change that is meant to make no difference at all, which the same comparison checks on real names:

- **Recordings are kept by number, not listed by name.** A `.wem` file named by its number is no longer made into a name and an entry when the directory is read, only when the index asks for it (`extractor/numbered-names.js`). Which file an id names, and which names fail the directory, are the same by construction, by test (`test/numbered-names.test.js`) and on two made-up archives. What it saves grows with the number of recordings, which the profile's `index` note gives as `externalRecordings`: with 490,000 of them among 1.2 million entries, `parse` and `scan` together went from about 1.2 s to about 0.45 s in Chromium and from about 1.5 s to about 0.5 s in Firefox. The directory's bytes (a few hundred megabytes) now stay in memory for as long as an archive that was indexed stays open, where the list of every name (about 80 MB) used to.
