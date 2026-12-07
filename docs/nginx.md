# Serve an exported catalog with nginx

This setup lets listeners open the Library and play music directly from your server. nginx serves the player and pre-decoded recordings as static files. Listeners can open the site without choosing a local `Data.p4k`.

## Prepare the files

1. Place the player checkout at `/srv/scmusic/player`. Its `public/` directory is the document root for exported-catalog mode.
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

    location /encoder/ {
        alias /srv/scmusic/player/node_modules/@ffmpeg/core/dist/umd/;
    }
}
```

Keep the trailing slashes on both aliases. The player requests files from the site root, so a request for `/data/catalog.json` should return `/srv/scmusic/catalog/catalog.json`.

## Verify playback

Run `nginx -t` and reload nginx. Open `http://music.example.com/data/catalog.json` to check the mapping, then visit `http://music.example.com/`, select a track, and press **Play**. The browser’s Network panel should show requests for the catalog JSON and audio under `/data/`.
