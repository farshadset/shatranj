# The Arvan gateway image: nginx plus the precompressed bot, runtime and engine
# files served directly from /srv/assets.
#
# The gateway used to proxy /models, /ort and /engine to the web container, which
# meant tens of megabytes went through Node, and every cold request was gzipped by
# the gateway on the way out. The files are static and pinned to the app build, so
# this image carries them and deploy/arvan/nginx.conf serves them with
# `gzip_static on` from /srv/assets. The `.gz` copies are produced here, at image
# build time, and never enter git.
#
# Built on the laptop for linux/amd64 by deploy/arvan/build-image.sh. The Arvan
# server only pulls or loads this image; it never builds it.

FROM alpine:3.20 AS assets

RUN apk add --no-cache gzip

WORKDIR /srv/assets
COPY public/models/ ./models/
COPY public/ort/ ./ort/
COPY public/engine/ ./engine/

# A missing weight would otherwise produce an image that starts cleanly and a bot
# that never moves. A stale .gz left in the checkout is dropped before compressing:
# gzip_static prefers the compressed copy, so it would keep serving an old model
# under a 30-day cache long after the weights changed.
RUN test -f models/maia3.onnx \
    && test -f ort/ort-wasm-simd-threaded.wasm \
    && test -f engine/stockfish-19-lite-single.wasm \
    && find . -name '*.gz' -delete \
    && find . -type f -exec gzip -9 -k {} \;

FROM nginx:1.27-alpine

COPY --from=assets /srv/assets /srv/assets
