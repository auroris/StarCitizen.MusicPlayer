# Serve an exported catalog with nginx

This setup lets listeners open the Library and play music directly from your server. nginx serves the player and the game's recordings as static files; each listener's browser requests the byte ranges it needs and decodes them, five seconds of music at a time. Listeners can open the site without choosing a local `Data.p4k`.

## Prepare the files

1. Place the player checkout at `/srv/scmusic/player`. The example below serves its renderer build, `renderer/`, directly.
2. Run `npm ci` in the checkout to install the audio decoder the player runs in the browser and the encoder used by the Export dialog, then `npm run build:renderer` to build the player into `renderer/`.
3. Put the exported catalog at `/srv/scmusic/catalog`, with `catalog.json` directly inside it. Keep the JSON files named in that manifest, the `audio/` directory of `.wem` recordings, and any referenced jukebox recordings under `sources/mods/JukeboxMusic/`. Everything you place in this directory is served under `/data/`. [CLI extraction instructions](versions-and-extraction.md#extract-a-catalog-from-the-cli)

## Configure nginx

Add this `server` block inside nginx’s `http` context. Replace the hostname and filesystem paths with yours. The example assumes the standard nginx `mime.types` file is included in the `http` context so browsers receive the correct JavaScript and JSON module types.

```nginx
server {
    listen 80;
    server_name music.example.com;

    root /srv/scmusic/player/renderer;
    index index.html;

    location /data/ {
        alias /srv/scmusic/catalog/;
    }
}
```

Keep the trailing slashes on the data alias. The player requests files from the site root, so a request for `/data/catalog.json` should return `/srv/scmusic/catalog/catalog.json`.

nginx answers range requests for static files by default, which is what the player relies on: it asks for the part of a `.wem` file that holds the next five seconds and receives `206 Partial Content`. Serve `.wem` files uncompressed, as nginx does unless `gzip_types` lists their type, because a range counts bytes of the file as stored. A server that ignores ranges still works; the browser then downloads each recording whole before playing it.

When serving `renderer/` directly, write the decoder into the document root. Playback needs it. `npm run build:renderer` empties `renderer/`, so run these steps again after each build.

```sh
cd /srv/scmusic/player
npm run build:decoder -- renderer
```

Copy the two encoder files as well to enable MP3, Vorbis, and Opus downloads. WAV downloads work without them.

```sh
mkdir -p renderer/encoder
cp node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.js node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.wasm renderer/encoder/
```

## Optional song share pages

To share a Library selection with a readable URL and a song-specific Discord card, run this command from the player checkout. Use the public origin where listeners will open the player.

```sh
npm run build:catalog -- --catalog /srv/scmusic/catalog --origin https://music.example.com
```

Set the nginx document root to the generated player:

```nginx
root /srv/scmusic/player/dist/catalog-site;
```

Keep the `/data/` alias. The generated site bundles the decoder and the gzip-compressed browser encoder (`encoder/ffmpeg-core.wasm.gz`), just like the Cloudflare site, so nginx serves both from the document root automatically. The build reads the catalog metadata and leaves the recordings in place. Rerun the command when the exported catalog, player, or public hostname changes.

Select a song in Library and copy the address bar. The default variation uses `/song/<name>/`; other variations use paths such as `/song/<name>/v2/`. Opening the link directly loads that variation. Serving `renderer/` continues to support hash links without a generation step.

## Verify playback

Run `nginx -t` and reload nginx. Open `http://music.example.com/data/catalog.json` to check the mapping, then visit `http://music.example.com/`, select a track, and press **Play**. The browser’s Network panel should show requests for the catalog JSON under `/data/`, and for each recording under `/data/audio/` a series of `206` responses of a few hundred kilobytes at most.

## Bandwidth

Playback keeps up when the connection carries the recordings' own bitrate, since the browser downloads only what it plays. A recording averages about 160 kbit/s. A single-layer piece needs about 0.2 Mbit/s, a 14-layer cue about 1.5 Mbit/s, and the heaviest cues in the 4.10 catalog just under 4 Mbit/s. All layers of a piece download, including those the current game state keeps silent. On a slower connection the affected layers join late rather than stopping the music.
