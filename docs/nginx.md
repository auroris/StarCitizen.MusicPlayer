# Serve an exported catalog with nginx

This setup lets listeners open the Library and play music directly from your server. nginx serves the player and pre-decoded recordings as static files. Listeners can open the site without choosing a local `Data.p4k`.

## Prepare the files

1. Place the player checkout at `/srv/scmusic/player`. The example below serves its `public/` directory directly.
2. Run `npm ci` in the checkout to install the browser encoder used by the Download dialog.
3. Put the exported catalog at `/srv/scmusic/catalog`, with `catalog.json` directly inside it. Keep the JSON files named in that manifest, the `audio/` directory, and any referenced jukebox recordings under `sources/mods/JukeboxMusic/`. Everything you place in this directory is served under `/data/`. [CLI extraction instructions](versions-and-extraction.md#extract-a-catalog-from-the-cli)

## Configure nginx

Add this `server` block inside nginx’s `http` context. Replace the hostname and filesystem paths with yours. The example assumes the standard nginx `mime.types` file is included in the `http` context so browsers receive the correct JavaScript and JSON module types.

```nginx
server {
    listen 80;
    server_name music.example.com;

    root /srv/scmusic/player/public;
    index index.html;

    location /data/ {
        alias /srv/scmusic/catalog/;
    }
}
```

Keep the trailing slashes on the data alias. The player requests files from the site root, so a request for `/data/catalog.json` should return `/srv/scmusic/catalog/catalog.json`.

When serving `public/` directly, copy the two encoder files into the document root to enable MP3, Vorbis, and Opus downloads. Playback and original-file downloads work without this step.

```sh
cd /srv/scmusic/player
mkdir -p public/encoder
cp node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.js node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.wasm public/encoder/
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

Keep the `/data/` alias. The generated site bundles the same browser encoder as the Cloudflare site, so nginx serves it from the document root automatically. The build reads the catalog metadata and leaves the recordings in place. Rerun the command when the exported catalog, player, or public hostname changes.

Select a song in Library and copy the address bar. The default variation uses `/song/<name>/`; other variations use paths such as `/song/<name>/v2/`. Opening the link directly loads that variation. Serving `public/` continues to support hash links without a generation step.

## Verify playback

Run `nginx -t` and reload nginx. Open `http://music.example.com/data/catalog.json` to check the mapping, then visit `http://music.example.com/`, select a track, and press **Play**. The browser’s Network panel should show requests for the catalog JSON and audio under `/data/`.
