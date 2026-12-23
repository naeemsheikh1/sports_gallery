#!/bin/sh
# Makes the browser-only demo in dist-demo: the same pages, without a server.
cd "$(dirname "$0")/.." && rm -rf dist-demo && cp -r public dist-demo && rm dist-demo/_headers dist-demo/malik.html dist-demo/*.webmanifest dist-demo/sw.js dist-demo/icon-*.png && cp demo/api.js dist-demo/api.js
sed -i '/rel="manifest"/d;/apple-touch-icon/d' dist-demo/index.html
