# Loader design: as lazy as possible

A proposal, partly built. Written 2026-12-08 against `optimize-filereader` at `496b3e3`, which is the baseline the early numbers are measured on; those come from the made-up archive of [continuation.md](continuation.md) (1.14 GB, a 346 MB directory of 1.2 million entries). Steps 1 to 5 are done. [Measured on the real archive](#measured-on-the-real-archive) has the game's own numbers, taken 2026-12-09 at `8af66f1`, and which of steps 6 to 9 they make worth doing.

The organising principle is the maintainer's: **as lazy as possible.** No byte is read until something needs it, and no JavaScript object is made from bytes until something asks for it. An object is a thin view: it is made from a buffer, or from a reference to a shared one, plus an offset, and it fills in a field only when the field is asked for. Every part of the design below is that principle applied, and each part says where it bends and why.

The short version:

- **Read only what is needed, as soon as it is known to be needed, in few trips.** Today's code reads exactly what it needs, but only at the moment it needs it, one read after another. In the redesign, each step of the index says first which bytes it will want, which the directory's names already decide. A reader then fetches those bytes concurrently, and the step runs as today over bytes in hand. Reading stays asynchronous at the edge. The code that turns bytes into a catalog stays synchronous and unchanged.
- **Start work the moment it is known to be needed, never before.** A web visit's index can start while the browser hashes the directory, but only when no saved or published index has the archive's size. In that case none can be its own, and the index is certainly needed. That is where most of the time a redesign can win lies, and it reads nothing speculatively.
- **Make objects as views over the directory and the entries' bytes.** Make them when they are asked for, and only to the depth asked.

The browser's AES becomes possible in the same move, but the evidence so far says it matters least.

## The pipeline today

Every host runs the same steps from `extractor/`. They differ in how bytes arrive and in what identifies an archive.

| Step | What it does | Reads |
| --- | --- | --- |
| `locate` | Finds the ZIP64 end records | 2 small |
| `directory` | Reads the whole central directory | 1 of 346 MB |
| `hash` | SHA-256 of the directory: with the size, the archive's identity (layout 8) | none |
| `parse` | Walks the records, tests names, keeps recordings by number (`central-directory.js`, `directory-scan.js`) | none |
| `scan` | Reads, decrypts, inflates and looks into the game-audio XML (`discovery.js`) | gathered; 1 on the fixture |
| `dump` | Parses the music soundbanks | 1 per bank, gathered where adjacent |
| `catalog` | Builds the cue graph; reads the other banks only if a recording is still missing | rarely |
| `desktop_media` | Reads each music recording's head to learn its format (`recordings.js`) | 1 per recording, more for a silent one |

All of it is synchronous: `catalog.js` calls `archive.read(name)` and gets bytes back. Each host makes that possible in its own way.

| Host | Reads with | Identity | Decrypts with |
| --- | --- | --- | --- |
| Web worker (`browser/archive-worker.js`) | `FileReaderSync`, one round trip each, about 0.4 ms whatever the size | `crypto.subtle.digest` of the directory, awaited in `open` before anything else | AES in WebAssembly (`browser/aes.js`) |
| CLI (`extractor/run.js`, `Archive`) | `fs.readSync` | none unless `--snapshot` | Node's `crypto` |
| Desktop app | `identify` in `desktop/install.cjs` streams the directory through Node's SHA-256; if no saved index matches, `desktop/index-worker.js` opens an `Archive`, which reads the directory again | that hash | Node's `crypto` |

### Where the time goes now

First visit, Chromium 158, five runs by turns on this machine (`first-visit.js`):

| Stage | ms | Notes |
| --- | --- | --- |
| `directory` | 144–180 | One `FileReaderSync` read |
| `hash` | 435–544 | The worker waits, idle |
| `parse` | 169–198 | After `496b3e3`; about 30 ms of it is copying into the module |
| `scan` | 160–183 | About 60 ms of it is inflating |
| `dump`, `catalog` | about 10 | |
| `desktop_media` | 92–104 | 300 recordings. The game's music has about 1,700: expect about 0.7 s |
| Total | 1,148–1,364 | |

The CLI, three runs: `directory` 163–249, `parse` 174–202, `scan` 179–206 (decrypt about 10 ms, inflate about 60 ms), `desktop_media` 10–67. It does not hash.

What the sequence costs, on the web: every stage waits for the one before it, and the longest stage, `hash`, keeps the worker's thread idle. On a real archive, `desktop_media` becomes the second-longest, and it is almost all read round trips.

## What a redesign can and cannot win

The same stages, overlapped where their inputs allow. Rough figures for the fixture in Chromium:

| Change | Saves | Depends on |
| --- | --- | --- |
| Parse, then build the index, while the browser hashes, when the archive's size already rules out every saved and published index | Up to the smaller of `hash` and `parse` + `scan` + `dump`: about 300–350 ms on a first visit to a new build | The digest really running off the worker's thread (prototype 1) |
| Parse each piece of the directory as it arrives | Up to the smaller of `directory` and `parse`: about 150 ms | Streamed reads being as fast as one large read (prototype 2) |
| Read recording heads concurrently, or from several workers | 0 to 30% of `desktop_media`: on a real archive 0 to 0.2 s | Earlier trials: reads asked for all at once were no faster; four workers were about 30% faster (continuation.md, "Tried and dropped") |
| Read the directory straight into the module's memory | About 30 ms, the copy in `parse` | Streaming (above), since `FileReaderSync` always hands back a buffer of its own |
| WebCrypto for AES | Unknown, probably little: the fixture decrypts 348 KB in 10 ms | How much the real archive encrypts (the profile's `decrypt` count), and the padding workaround (prototype 4) |

With the first two, the first visit's critical path becomes roughly `max(directory, parse)` + `max(hash, scan + dump + catalog + desktop_media)`: about 0.65–0.75 s on the fixture where it is 1.15–1.35 s now. On a real archive, `desktop_media` at about 0.7 s would outlast the hash, so recording reads become the next limit.

What it cannot win: the directory must still be read and hashed in full, because that hash is the identity the saved indexes, the published snapshots and the desktop app all share. A cheaper identity would mean a new layout and re-exported snapshots, and would be weaker. A saved or published index (the common case) gains nothing from overlapping, because it never parses. It must not lose anything either (see "Risks").

## Proposed design

### 0. The principle, and where today's code already keeps it

| Already lazy | How |
| --- | --- |
| Recordings named by number | Kept as a place and a number in two typed arrays over the directory's bytes; a name and an entry are made only when asked (`numbered-names.js`) |
| Names the index has no use for | Tested as bytes and never made into strings (`name-test.js`, `directory-scan.js`) |
| Soundbanks other than the music's | Not read unless a recording is still missing (`catalog.js`) |
| Recordings | Only a head window read, not the whole file (`recordings.js`) |
| A saved or published index | Mounted; the directory is read and hashed, never parsed |

| Still eager | What is made that may never be asked for |
| --- | --- |
| Every named entry the filter keeps | A name string and an entry object (`{ size, packed, header, encrypted, method, crc }`, from `entryAt`) per kept name, in a `Map`, though discovery asks only about names and reads only a few thousand of the entries |
| Each entry asked of a numbered name | (Fixed in step 5.) A new object every time it is asked (`entryAt` in `numbered-names.js`), instead of one view |
| Each XML file looked into | The whole file as a Latin-1 string to test it for a few words, before deciding whether to parse it at all. A byte test was tried and was slower (continuation.md, "Tried and dropped"), so this stays until a faster one exists |
| Each music bank | Every HIRC object parsed into an object, though the cue graph follows only what events reach |


### 1. Plan, fetch, then run: read only what is needed, in few trips

The steps that turn bytes into a catalog (`discovery.js` after its reads, `soundbanks.js`, `cue-graph.js`, `recordings.js`'s parsing) stay synchronous and unchanged. Asynchrony stays at the edge:

- **A byte source per host.** `{ size, readSync(offset, length), read(offset, length) → Promise }`. Web: `readSync` is `FileReaderSync`; `read` is `file.slice().arrayBuffer()`, or a stream for long ranges. Node and Electron: `fs.readSync` and `FileHandle.read`. The source counts reads for the profile, as `reading` does now.
- **Rounds.** `buildCatalog` becomes an async function made of the rounds its data already forces. Which files each round needs is known before it reads anything:
  1. The XML files `lookedInto` picks (names alone decide them).
  2. The music banks, decided by round 1's triggers and `referencedFiles`.
  3. The other banks, only when `sought` is not empty.
  4. Recording heads: one 4,096-byte window for each recording the catalog plays (`WINDOW` in `recordings.js`).
- **Prefetch with a synchronous fallback.** Before each round, `await archive.prefetch(entries)` fetches, decrypts and keeps those entries' bytes, with reads planned as `gathered-reads.js` plans them now and several in flight. The round then runs today's code, whose `archive.read` is served from what was fetched. Anything the plan did not foresee is read synchronously, as now. An example is a silent recording, whose cursor reads on in growing windows. So a wrong plan costs time, never a different answer. This generalises `gather()`, which `discovery.js` already calls.
- **Failures where they happen today.** A prefetch never throws. A read that failed is remembered, and the error is thrown when the synchronous code asks for that entry. That keeps the same first error and the same message, which is how `gathered-reads.js` already behaves.

This keeps the catalog code, its order and its error behaviour exactly as they are. Only the sequence of reads changes.

Laziness holds because a round fetches only the entries its code will ask for, and the list comes from names the directory already gave. Two places bend the rule, both deliberately, because a read's round trip costs more than its bytes:

- Gathered reads take in gaps of up to 64 KB between needed entries.
- A recording's head is read as a 4 KB window.

Both already do this today, and both say how many bytes they read beyond what was needed (the profile's `read` bytes against the entries' sizes).

### 2. The directory: streamed, parsed as it lands, hashed once

- After `locate`, the directory's length is known. Allocate one `WebAssembly.Memory` large enough for it, plus the scan's tables, up front: growing memory would detach the buffer `numbered-names.js` keeps.
- Read the directory as a stream (web: `file.slice(...).stream()`; Node: `FileHandle.read` into that memory in pieces). Copy each chunk into place. Hand each completed run of records to the scan, which then works in place, without the 1 MB window copy.
- When the last chunk lands, start `crypto.subtle.digest` on the whole buffer. WebCrypto has no incremental digest, and a SHA-256 in WebAssembly would be several times slower than the browser's. Node uses its own incremental hash, fed chunk by chunk.
- The directory's bytes stay where they landed, as `numbered-names.js` needs them. That is the same memory held today (about 346 MB), now inside the module's `Memory`. They become the shared buffer that every entry view (section 4) refers to.
- The directory is needed in full for the identity, so streaming reads nothing it would not.

### 3. The web worker: start the index as soon as it is known to be needed

An index is needed when no saved or published index is the archive's own. Ownership is size plus directory hash, and the size is known as soon as the file is picked. If no saved row and no published row has that size, none can be the archive's own, and the index is needed before the hash is in.

- The page passes `open` the sizes of the candidate indexes: what `db.versions()` holds, and the published list, which the page fetches while the directory is read. Each id carries its size (`identityOf` in `public/index-snapshot.js`).
- **No candidate of that size:** the worker parses as the directory lands, and starts the index's rounds while the browser hashes. `open` still answers with the hash when it resolves, which the saved index needs. `index` then awaits the build already under way.
- **A candidate of that size:** the worker does exactly what it does now. It reads and hashes, answers `open`, and parses nothing unless `index` is called. A saved or published index therefore reads and makes nothing more than today, and answers no later.
- When the same size turns out to have a different hash (another build of the same size, which is very rare), the index starts after `open`, as it does today.

There is no speculation, so nothing ever needs cancelling, and no byte is read or object made that the visit does not use. The cost is a small change to the worker's protocol: `open` takes the candidate sizes.

### 4. Entries and names as views over the directory

- **An entry is a view.** Each entry becomes `{ directory, place }` with getters for `size`, `packed`, `header`, `encrypted`, `method` and `crc`. Each getter reads its field from the directory's bytes the first time it is asked, and keeps it. The checks `checkEntryAt` makes today still run when the directory is read, so a broken record fails as early as it does now. A view only defers making the object.
- **One view per record.** A numbered name asked for twice gives the same view, not two objects as today.
- **Named entries kept by place.** The kept records that are not numbered are held as places in a typed array, like the numbered ones. The `Map` that `central-directory.js` answers becomes the same Map-like reader `numbered-names.js` already provides for its own entries, covering both kinds. A name string is made when a caller lists or looks up names. Discovery does list them all (`named.keys()`), so the strings are still made there, but the entry objects behind them are not.
- **Where views stop.** The catalog that is saved, published and compared byte for byte holds plain values. A view gives its plain form through `toJSON()`, and `recordings.js` stores that form in `catalog.entries`, so the serialised catalog cannot change.
- **Banks (later, if a profile asks for it).** Today a music bank is parsed into an object for every HIRC entry. A view would index each object's id and place in one pass and parse an object only when the cue graph reaches it. The `dump` stage is about 10 ms on the fixture, so this waits for a real profile. The parity rule for it is strict: the first and last of duplicate ids must be chosen exactly as now, and the iteration order of anything that is listed must not change.

### 5. The desktop app and the CLI

- **One pass over the directory.** On a first index, the desktop app reads its 346 MB twice: once in `identify` to hash it, and once in the index worker to parse it. Instead, the index worker should hash and parse in the same streamed pass and report the hash with the catalog. `identify` still hashes for the saved-index check; when that check misses, it passes the directory's bytes to the worker (transfer a `SharedArrayBuffer`, or read once in the worker and let `identify` wait for its hash).
- **Prefetch.** The same rounds apply. Node's reads are cheap (`desktop_media` 10–67 ms for 300 here), so the gain is small. The point is that all three players run the one async `buildCatalog`.
- **Node's crypto stays.** It is synchronous and fast.

### 6. AES

- Keep `browser/aes.js` for the synchronous fallback.
- Decrypt in the prefetch with WebCrypto only if a real profile shows decryption matters. WebCrypto's AES-CBC insists on PKCS#7 padding, and the game's entries have none. The workaround is to append one block, `encrypt(key, iv = last ciphertext block, empty)`, so that decryption finds a whole padding block and strips it. That is an extra call per entry, which is why it may lose to the WebAssembly function on many small entries.

## Risks to catalog parity

The rule stays: the catalog is byte for byte what `2ffd75e` builds, with the same failures.

| Risk | Why it would differ | Guard |
| --- | --- | --- |
| Order of processing | Bank order (path order, last bank wins for an embedded recording), XML order (bindings) | Async only fetches; each round processes its list in today's order with today's code. A test runs the async build against the synchronous one on every fixture. |
| First error | A prefetch could meet file B's failure before file A's | Prefetch never throws; errors surface where the synchronous read would have thrown |
| Reads past what was planned | A cursor that reads on (silent recordings), an entry larger than its window | Synchronous fallback reads it exactly as now |
| Starting early on size | An index started for an archive that turns out to have a saved one | Cannot happen: it starts only when no candidate has the size, and size is part of identity. The build that started is the one `index` returns |
| Entry views | A view serialised as `{}`, or a field read from the wrong place; a getter failing late where `entryAt` failed early | `toJSON()` gives the plain entry and `catalog.entries` stores that; every record is still checked when the directory is read; a test compares each view's plain form with `entryAt` over the fixtures and the fuzzed records of `test/directory-scan.test.js` |
| Name order | The Map-like reader listing names in another order than the Map | `numbered-names.js` already merges by place to keep the Map's order; the merged reader extends that and is tested against a real `Map` |
| Streamed directory | A record split across chunks; truncated or broken directories | The scan already handles pieces and broken directories (`test/directory-scan.test.js`); run the same cases through the stream |
| WebCrypto AES | Padding trick wrong for some length; different error for a bad length | Check against Node's on every length up to a few blocks and on the fixture; the length check stays before the call |
| Identity | Hash of different bytes (a chunk boundary bug) | Unchanged scheme; tests compare the streamed hash with `install.cjs`'s and the old worker's |
| Memory | Speculation plus prefetch holding more | Budgets as in `gathered-reads.js`; the profile reports bytes held |

Timing-only differences, such as when `open` answers or how reads are grouped, are not catalog changes. A change to what a run can fail on would be one, and goes in [pending-review.md](pending-review.md) if it ever proves necessary. None is planned.

## Migration, in steps that each keep parity

1. **Profile a real archive first** (continuation.md, "First things to do"). The priorities below assume `hash` and `desktop_media` dominate. The real `decrypt` bytes, read counts and directory size decide whether steps 8 and 9 are worth doing.
2. **Byte source** (done: each host's archive has `readAt` and, for rounds, an async read: `file.slice().arrayBuffer()` in the web worker, `fs.read` under Node).
3. **Async `buildCatalog` in rounds, with prefetch and fallback** (done, below). It runs today's code between awaits. Test: the async and synchronous builds give identical catalogs and identical failures on every fixture and on fuzzed broken archives. Then switch the CLI, desktop worker and web worker to it.
4. **Start the index on size in the web worker** (done: the page asks for `index` at once when nothing has the size, and a helper worker hashes). Test with `test/archive-session.test.js` cases for each order of calls, and that a matching size changes nothing.
5. **Entry views and the merged name reader**, each entry made once and only when asked (done, below).
6. **Streamed directory into the module's memory**, parsed as it lands. The window copy goes. Node reads into the same memory.
7. **Desktop single pass**: hash and parse together; no second read of the directory.
8. **Concurrent recording heads** (several reads in flight, or several workers on the web), only if the real `desktop_media` is large.
9. **WebCrypto AES in the prefetch**, only if the real `decrypt` is large.

Steps 2 and 3 are the foundation, and on their own they should be no slower. Step 4 is the bulk of the gain on a first visit. Step 5 is the principle carried into the entries, and saves memory more than time. Each later step stands alone.

## What to prototype first

Each prototype tests an assumption the plan rests on. They are ordered by how much of the gain each one carries. Each can be done in `test/perf/` without touching the players.

1. **Does the digest overlap with the worker's work?** In a worker, time `crypto.subtle.digest` of 346 MB alone. Then time it again while the worker parses the same directory (the real `parseCentralDirectory`). Do this in Chromium and in Firefox. If the two together take about the larger of the two, step 4 holds. If they take about the sum (a shared thread, or memory bandwidth), most of the gain is gone, and the plan shrinks to steps 2, 3 and 6.
2. **Streamed directory read.** Compare `file.slice().stream()` into a preallocated `WebAssembly.Memory`, scanning each chunk, against one `FileReaderSync` read followed by `parse`. Use a file picked from disk, not fetched, and test both browsers: Firefox's `directory` stage was 400–550 ms, so it may gain the most. The thing to measure is whether chunks arrive fast enough for parsing to hide behind them.
3. **Concurrent head reads, from a picked file.** Read 1,700 windows of 4 KB, spread over a gigabyte, in five ways: `FileReaderSync` one by one; `slice().arrayBuffer()` with 1, 4 and 16 in flight; and four workers. The earlier trial used a fetched file, and its reads were 70 KB.
4. **WebCrypto AES-CBC without padding.** Check correctness against Node's `aes-128-cbc` with no padding on lengths 16 to 64 KB. Measure throughput on the fixture's encrypted entries against `browser/aes.js`, including the per-call overhead.

5. **How many kept names and entries are made, and what they hold.** On the fixture and on a real archive, count the named entries the directory keeps, how many of their entries an index asks for, and the heap the `Map` takes. That tells how much step 5 saves. Today's guess is a few thousand asked for out of many more kept.

### Prototype 1, done: the digest does not overlap in Chromium

`test/perf/digest-overlap.js`, Chromium 158, five rounds interleaved, 330 MB directory, four cores:

| Run | ms |
| --- | --- |
| `crypto.subtle.digest` alone | 448–531 |
| `parse` alone | 162–206 |
| Digest asked for, then parse, then digest awaited | 595–688 |
| 300 ms of arithmetic, alone / with the digest asked for first | 300 / 737–830 |
| The same parse in 8 MB slices, alone / with the digest | 423–474 / 856–974; the digest done at 440–510 |
| From the picked file to directory read, hashed and parsed: as now | 784–914 |
| The same with a second worker sent a copy to hash | 871–963 |
| The same with a second worker reading and hashing its own copy | 650–797 |

In Chromium the digest takes the calling worker's thread for as long as it runs: work that touches no memory at all is delayed by the whole digest. Overlap is had only by hashing in another worker. Sending that worker a copy costs more than it saves (the copy, and the transfer), but a worker that reads the directory itself from the `File` runs alongside: 650–797 ms against 784–914 ms, close to the read plus the longer of hash and parse. That bends the principle, since the directory is read twice, once by each worker. The bytes are needed in both places, and the read is the browser's work in its own process, not the parsing worker's. Firefox could not be run where this was measured. It has since been, on the real archive, and behaves the other way: see [Measured on the real archive](#measured-on-the-real-archive).

So section 3 changes: when the index is known to be needed, the hash is made by a helper worker that reads the directory on its own. The parsing worker reads, parses and starts the index without waiting.

### Step 4, done

Built as section 3 says, with the hash always made by the helper:

- `browser/hash-worker.js` reads the directory from the `File` and hashes it.
- The page starts the helper beside the archive worker and joins the two with a `MessageChannel`. A helper that the archive worker started itself could not start until the archive worker's thread was free, which in four of seven runs added about 650 ms.
- `open` locates the directory and waits for the helper's hash, reading nothing more on the archive worker. `index` may be called while it waits.
- The page asks for `index` at once when `indexNeeded()` (`browser/archive-index.js`) finds no saved or published index of the archive's size. Otherwise it waits for the hash and `archiveIndex()` decides, as before.

On a saved or published visit, the directory is read once, by the helper, as it was once before. On a first visit, it is read twice, once by each worker, at the same time.

Chromium 158, `first-visit.js`, six rounds, each round being one build's first visit and then its saved visit, the builds by turns:

| | Before (`7d2d713`) | After |
| --- | --- | --- |
| First visit, total | 1,232–1,415 ms | 888–1,066 ms |
| Saved visit, total | 748–826 ms | 742–807 ms |
| The helper's hash on a first visit (its read, its digest) | | 772–922 ms (211–248, 480–576) |

The catalog hash was the same in every run. On a first visit the helper's hash is now the critical path: the archive worker finishes its index (parse, which now includes the directory read, 386–465 ms; then the rest) before the hash arrives.

Prototype 1 decided whether the time a redesign can win is there. If the digest and parsing cannot overlap, steps 3 and 4 still keep the principle and cost nothing. The larger gain then has to come from reads, through prototypes 2 and 3.

### Steps 2 and 3, done

The steps that read are generators of rounds (`extractor/rounds.js`). `discoverSteps` yields the XML files it will look into, `catalogSteps` the music banks and then, when it needs them, the other banks, and `recordingSteps` the recordings' heads (and the standalone tracks', for their descriptors) with any file read whole. A round names entries and nothing else; the step then reads them as it always did. Two drivers run the same generator:

- `buildCatalog` (`runRounds`): each round is `archive.gather`ed. Its reads are planned as `gathered-reads.js` plans them and made when first asked for: before this change, only the XML round was gathered.
- `buildCatalogAsync` (`runRoundsAsync`): each round is `archive.prefetch`ed. Its runs are read now, up to eight at once (`prefetchReads`), then served as `gatherReads` serves them. A run that cannot be read ahead is read when asked for, so a failure is thrown where it always was, with the same message.

The web worker, the desktop index worker and the CLI's `--index-only` run `buildCatalogAsync`. The export path still runs `buildCatalog`. What a round holds is the bytes of its runs until the next round starts: for the recordings' heads, about 69 KB each (a local header's room and `RECORDING_HEAD`), about 117 MB for the game's 1,700, inside the 256 MB budget.

Tests (`test/rounds.test.js`): both drivers give the same catalog. In the async build, every read the steps ask for is answered from what was read ahead. 71 archives with a local header or data spoiled somewhere (18 of which fail) come out identically under both. An archive whose reads all fail ahead indexes as it would have.

Measured, interleaved:

| | Before (`6b05a97`) | After |
| --- | --- | --- |
| Chromium 158, `desktop_media` (300 recordings) | 104–153 ms | 73–87 ms |
| Chromium 158, first visit total | 869–917 ms | 808–987 ms |
| Chromium 158, saved visit total | 718–796 ms | 690–798 ms |
| CLI `--index-only`, sum of stages | 549–602 ms | 555–587 ms |

The first visit's total does not move because the helper's hash is its critical path (747–789 ms here), and the index finishes before it. The recording reads are what grows on a real archive, with about 1,700 recordings to the fixture's 300: there, at the same rate, the rounds would save about 0.15–0.35 s. Node's reads were never round trips, so the CLI is unchanged. The catalog hash was the same in every run, and the CLI's file is still byte for byte `2ffd75e`'s.

### Step 5, done

- `parseCentralDirectory` keeps, for each name it keeps, only where its record is (a `Map` of name to place), and answers with a reader of it (`PlacedEntries`: `get`, `has`, `size`, `keys`, `values`, `entries`, `forEach`). Recordings kept by number go through `numbered-names.js` as before, and both kinds make their entries through the same function.
- An entry is `entryView(dir, p)` (`p4k-entry.js`): a plain object whose six fields are accessors that read the record when first asked for and then become ordinary properties. Asking for `size`, `packed`, `header` or `encrypted` walks the extra field once; `method` and `crc` each read one number. It spreads, compares and serialises as the old object did, keys in the same order.
- There is one view for each record, made when the record is first asked for, however often and by whichever name it is asked for. Before, every named entry the filter kept (2,002 on the made-up archive) was made when the directory was read, and a recording kept by number got a new object each time it was asked for (the index asks 2,703 times).
- Each kept record is still checked when the directory is read (`checkEntryAt`), so a record that cannot be read fails there with the same message, and a view never fails.

On the made-up archive this changes no timing measurably, as expected: CLI sum of stages 505–588 ms before and 508–536 ms after (four each, by turns); Chromium 158 first visit 784–937 ms and 839–947 ms, saved visit 761–810 ms and 677–784 ms. The catalog hash was the same in every run, and the CLI's `--index-only` file is still byte for byte `2ffd75e`'s. What it changes is how many objects the directory leaves behind, which grows with the number of names a real archive's filter keeps.

## Measured on the real archive

Taken 2026-12-09 at `8af66f1`, on the maintainer's PC (Ryzen 7 3700X, 32 GB), with the two installs it has:

| | LIVE 4.10.201.48085 | PTU 5.0.204.12554 |
| --- | --- | --- |
| Archive | 162,369,069,056 bytes | 168,041,472,000 bytes |
| Directory | 475,537,875 bytes (454 MB) | 485,790,901 bytes (463 MB) |
| Recordings kept by number (`externalRecordings`) | 118,484 | 120,020 |
| XML files read / parsed | 2,422 / 58 | 2,460 / 68 |
| Soundbanks / music banks | 2,410 / 37 | 2,448 / 37 |
| Recordings the catalog plays | 3,437 | 3,471 |
| Entries decrypted | 0 | 0 |
| Other banks read (`otherBanks`) | 0 | 0 |

The archive is over a hundred times the fixture, so it cannot be fetched into a browser: `digest-overlap.js` and `first-visit.js` now wait for it to be picked on a file input instead (`--pick`, and always for an archive over 4 GB). The browsers were driven with Playwright's `setInputFiles`, Chrome 158 by its path and the installed Firefox 162 through `firefox.launch({ channel: "moz-firefox" })`. Firefox refuses port 4190 (a banned port) unless `network.security.ports.banned.override` names it. Every run below except the first of the day read a warm disk cache: that first one, a Chrome first visit to PTU, took 9.3 s, `desktop_media` alone 3.9 s.

### Prototype 1 in both browsers

`digest-overlap.js` on LIVE, five rounds each:

| Run | Chrome 158 | Firefox 162 |
| --- | --- | --- |
| `digest` alone | 408–430 ms | 424–483 ms |
| `parse` alone | 308–315 | 318–380 |
| `together` | 726–751 | 501–539 |
| 300 ms of arithmetic with the digest | 698–739 | 467–517 |
| Picked: as before step 4 (read, hash, parse) | 1,237–1,257 | 1,463–1,514 |
| Picked: a helper sent a copy | 1,021–1,113 | 1,274–1,391 |
| Picked: a helper reading its own copy (step 4) | 942–1,050 | 2,253–2,316 |

Chrome is as on the fixture: its digest holds the thread, and a helper reading its own copy is the best of the three. Firefox is the opposite on both counts. Its digest runs beside the worker's own work (`together` is about the longer of the two plus 100 ms), and two workers reading the same `File` at once take about as long as reading it twice one after the other, so step 4's helper is the worst of the three there.

### First visits

PTU, which no published index has the size of, so step 4 starts the index at once. By turns with `7d2d713` (the build before step 4), three of each:

| | Chrome `7d2d713` | Chrome now | Firefox `7d2d713` | Firefox now |
| --- | --- | --- | --- | --- |
| Total | 8,526–9,094 ms | 6,652–6,932 ms | 7,652–8,494 ms | 8,348–8,551 ms |
| `directory` | 454–489 | (in `parse`) | 752–1,224 | (in `parse`) |
| `hash` (now the helper's) | 434–439 | 1,111–1,214 | 469–542 | 2,841–4,332 |
| `parse` (now with the read) | 340–375 | 992–1,089 | 342–352 | 2,687–2,834 |
| `scan` | 2,298–2,351 | 1,740–1,832 | 1,904–1,978 | 1,522–1,601 |
| `dump` | 354–397 | 338–364 | 513–553 | 506–615 |
| `desktop_media` | 2,543–2,934 | 1,354–1,382 | 1,483–1,677 | 1,160–1,230 |

The page's own stages after the worker's, in every run of the current build: `save index` 711–781 ms in Chrome and 895–1,268 in Firefox, `start player` 526–589 in both.

The catalog hash was the same in every run of a build, in both browsers and both builds. In Chrome, the branch takes a first visit from about 8.8 s to 6.8 s; the rounds (steps 2 and 3) roughly halve `desktop_media`. In Firefox the rounds gain about as much, and step 4's double read loses it again: `parse`, which now includes the archive worker's read, takes 2.7 s against 1.1–1.6 s for read and parse before.

LIVE does not start early: the published LIVE snapshot (layout 6, never used to skip indexing) has the same size, so `indexNeeded` says "maybe" and the page waits for the hash. Its first visit, by turns with PTU in the same sitting, was 7,056–7,193 ms in Chrome (PTU 6,352–6,683) and 8,582–8,954 ms in Firefox (PTU 8,253–8,726). Re-exporting the published snapshots at layout 8 (continuation.md, "First things to do", item 3) takes LIVE's first visit off this path altogether.

Where a Chrome first visit's time goes now, so: `parse` with the read about 1.0 s, `scan` 1.75 s (about 1,800 reads for 23 MB: the XML files lie scattered, about one read each), `dump` and `catalog` 0.5 s, `desktop_media` 1.35 s (3,600 reads), then the page's 1.3 s.

### The CLI and the desktop app

The desktop index worker runs `buildCatalogAsync` exactly as the CLI's `--index-only` does, so the CLI's stages are its stages. The CLI on PTU, by turns with `2ffd75e`, three of each, wall time: 5,889–5,981 ms before and 2,379–2,528 ms now (the very first `2ffd75e` run, on a cold cache, took 20 s and is left out). Stages now, over six runs on both archives: `directory` 139–148 ms, `parse` 245–257, `scan` 528–577, `dump` 176–206, `catalog` 78–89, `desktop_media` 212–256, `write` 152–240. The desktop app's `identify` hashed the directory in 246–267 ms. The desktop app itself was not launched.

### Catalog parity

`--index-only` from `2ffd75e` and from `8af66f1` wrote byte-for-byte identical files on both archives, three runs each (LIVE `afb6e7e9…`, PTU `17ce05cc…`). Neither run read any non-music soundbank (`otherBanks.read` 0, `soughtFor` empty), which settles the soundbank question in [pending-review.md](pending-review.md) for these two builds.

### What the numbers say about steps 6 to 9

| Step | Verdict | Why |
| --- | --- | --- |
| 9. WebCrypto AES | **Drop** | Nothing the index reads is encrypted: `decrypt` was never called on either archive. |
| 8. Concurrent reads, several workers | **Do first, and widen it to `scan`** | Read round trips are now most of a Chrome first visit: `scan` (1,800 reads) and `desktop_media` (3,600 reads) are 3.1 s of the worker's 4.6 s. Four workers were about 30% faster in the earlier trial, so about 0.9 s, more than any other step. The real archive has 3,437 recordings, twice the 1,700 this document guessed. |
| New: no double read in Firefox | **Do before 6** | Firefox's digest overlaps in the worker that asks for it, and two workers reading at once cost twice. In Firefox, the archive worker should read the directory once, ask for the digest itself, and parse meanwhile: by prototype 1, about the read plus 0.5 s, against 2.7 s now. This needs the page to choose by browser, or by a measurement it takes. |
| 6. Streamed directory | **Later, small** | In Chrome the read is 0.5–0.65 s and the walk about 0.35 s of `parse`'s 1.0 s; parsing as it lands could hide the walk, up to 0.35 s. In Firefox the gain depends on the double read being gone first. |
| 7. Desktop single pass | **Only alongside 6** | It saves the second read of the directory, `directory` 139–148 ms of about 2.1 s (`identify` plus the index). |

Two costs outside steps 6 to 9 are as large:

- **The page after the worker:** `save index` and `start player` are 1.2–1.8 s together, a fifth of a first visit. Nothing has profiled them.
- **The XML files looked into:** 2,422 read and unpacked to parse 58. Which files are looked into is decided by their names, so a narrower name rule would save reads in every player. It changes nothing in the catalog only if no file it turns away could have held a trigger, which is a parity question to check against both archives before building it.

### Follow-up, the same day

Decided with the maintainer and a design review after the numbers above; measured on PTU, by turns, three runs each, in a quieter sitting than the first (totals are lower throughout).

- **Several reader workers: not built.** Prototype 3 (`test/perf/head-reads.js`, the catalog's 3,474 recording heads of 66 KB): in Chrome 158, 8 `arrayBuffer()` reads in flight from one worker took 703–1,085 ms and 8 reader workers 699–972; in Firefox 162, 465–468 against 393–433. The rounds already read 8 at once, so step 8 as written gains nothing. A smaller window gains little too: in Chrome a read costs its round trip whatever its size (4 KB 624–857 ms, 64 KB 914–979), and though what each recording's first look needs is 5.2 KB at the median, a tenth need more than 16 KB and would cost a second read. `RECORDING_HEAD` stays 64 KB.
- **Recording heads in rounds of 512** (`BATCH` in `recordings.js`), so a round holds about 36 MB however many recordings a build has; PTU's single round was 234 MB, near the old 256 MB budget past which a round silently went unread ahead. The budget is now 512 MB, at the maintainer's request. `desktop_media` in Chrome: 1,116–1,153 ms against 1,084–1,128 in one round.
- **One read of the directory by default.** The hash helper runs only where `navigator.userAgentData` exists (Chromium). Elsewhere the archive worker reads the directory once, asks for the digest itself, and parses while it runs. Firefox first visit 3,752–4,215 ms against 4,002–4,169 with the helper; a third way, the archive worker posting a copy to the helper, took 4,941–5,407 in Firefox and 4,357–4,790 in Chrome (against 4,040–4,820), so it was dropped. In this sitting the helper's own read in Firefox took 0.85–0.97 s, against 2.2–2.4 s in the first, so the double read's cost varies with the machine's state; one read is never worse.
- **Step 9 dropped:** nothing the index reads is encrypted.
- **Published snapshots re-exported at layout 8:** LIVE 4.10.201.48085 replaced, PTU 5.0.204.12554 added. A first visit to either build now downloads its index.

The common visits, PTU, the page's totals:

| | Chrome 158 | Firefox 162 |
| --- | --- | --- |
| Saved here | 1,563–1,637 ms | 1,444–1,492 ms |
| Published | 1,827–1,893 | 1,917–2,056 |
| First, building | 4,694–5,265 | 3,638–3,909 |

A saved visit is the directory read and hashed (811–903 ms), the saved index read from IndexedDB (198–289) and the player started (289–360). A published one is the read and hash (826–931), the download (412–449), its save (142–320) and the start (268–300).

The scan split, from the new `xmlMs` note and `prefetch` count. CLI: `scan` 524–590 ms, of which the reads ahead about 70, unpacking 129–144, the text test (a Latin-1 string and four expressions per file) 60–68, `xml()` 195–248 for 58–68 files, and going through what they declare 54–63. Chrome: `scan` 1,184–1,424 ms, of which waiting on the reads ahead 491–568, unpacking 119–158, the text test 228–273, `xml()` 261–324, the rest 54–64. Firefox: 842–859, of which 137–140 waiting, 223–276 testing, 250–260 parsing. Of `xml()`'s time on the CLI, binary CryXML is 28–44 ms (32–35 files) and text XML through fast-xml-parser 114–203 ms (26–33 files).

### Hosts

The players run the same steps on different hosts, each supplying how bytes are read, hashed and had:

| Host | The archive | Reads | Hash of the directory |
| --- | --- | --- | --- |
| Desktop app | An install folder (`desktop/install.cjs`) | Node | `identify`, streamed through Node's SHA-256 |
| CLI, local server | An install folder | Node | Only for `--snapshot` |
| Published music site | No archive: an exported catalog's recordings over HTTP | | |
| Web, Chromium | Picked with `showOpenFilePicker`, its handle kept on the install row and reopened on the next visit (at once if still allowed, else with one click); the file input otherwise | The archive worker, 8 at once | A helper worker reads and hashes it while the archive worker parses |
| Web, other browsers | The file input, each visit | The same | The archive worker reads it once and hashes it, parsing meanwhile |

The two web hosts are `browser/web-hosts.js`, which the page asks for once. Everything else (`extractor/`, `browser/archive-session.js`, the worker) is the same for both: the session takes a `hashRange` that answers `null` when there is no helper. The file picker is chosen by capability; the helper by engine (`navigator.userAgentData`), since nothing says whether a browser's digest holds its thread.

On a published or first visit the index is saved after the player starts, not before: Chrome published visit 1,683–2,039 ms against 1,748–1,878 before, Firefox 1,773–2,376 against 1,991–2,581 (three each, by turns; the save itself is 230–383 ms after).

XML step 1, one test for the union of the two content tests before either (`MAYBE` in `discovery.js`): the text test in Chrome 198–242 ms against 216–296, Firefox 208–247 against 230–277, CLI 45–53 against 55–66; catalogs unchanged.

### The XML kernel

`extractor/xml-kernel.c`, built with clang into WebAssembly (`npm run build:xml-kernel`, which writes `extractor/xml-kernel-wasm.js`; the build is committed, so nothing else needs a compiler), does what the scan asks of an XML file in one pass over its bytes: which of the content words it holds, and for a file worth parsing, only the elements `game-audio-xml.js` reads, as offsets that `extractor/xml-kernel.js` makes into nodes. The words and the element names come in as tables (`XML_WORDS` in `discovery.js`, `READ_ELEMENTS` in `game-audio-xml.js`). It walks CryXML with every check `readCryXml` makes, and reads text XML only within a strict subset pinned to fast-xml-parser 5.12.1 (the comment at its head lists it). Anything else, broken or merely unusual, it is not sure of, and `extractor/xml.js` reads it as before, failing where it always did. Export artifacts, which need whole trees, use the parsers throughout.

How it was checked, and must be again after any change to it or to fast-xml-parser (`test/perf/xml-kernel/`):

- `differential.js`: every XML file the scan looks into in LIVE (2,422) and PTU (2,460), all parsed both ways. No disagreement in the words or in the elements, nor in what `declaredNames`, `triggerEvents` and `referencedFiles` make of them (6,730 names, 62,643 triggers and 2,398 files on LIVE). Not sure of 12 files in each, 0.07% of the bytes, none of them a file the index parses.
- `fuzz.js`: made-up text and CryXML with what the parser treats specially (entities, comments, CDATA, duplicate and padded attributes, wide spaces, the names it refuses or renames, nesting 90 to 300 deep), and real files spoiled. No disagreement in 88,000. The kernel before the reserved-name and depth rules failed it.
- `test/xml-kernel.test.js`: the rules one by one, and the words against the expressions over every byte value.

Catalogs: the CLI's `--index-only` files, the desktop index worker's catalog and the web player's catalog hash are the same as before on both archives. Measured by turns, three each:

| | Before (`0f7c514`) | With the kernel |
| --- | --- | --- |
| CLI `scan` | 507–537 ms | 342–349 ms |
| Chrome 158 `scan`, PTU first visit | 1,019–1,128 | 687–804 |
| Firefox 162 `scan` | 839–871 | 511–517 |
| Chrome first visit | 3,844–4,302 | 3,584–3,988 |
| Firefox first visit | 3,636–3,775 | 3,399–3,550 |

What the scan does with the files once read fell from about 0.5 s to 0.14 s in Chrome (the `xmlMs` note); what is left of it is mostly waiting on the reads ahead (about 0.5 s in Chrome) and unpacking.
