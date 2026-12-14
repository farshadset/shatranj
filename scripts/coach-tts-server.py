#!/usr/bin/env python3
"""
A local server that lets the preview page try the Persian VITS voices.

The preview page is static and the TTS models are PyTorch models: they cannot run
in the browser, so the "with my voice" section records a clip in the page and posts
it here, where MOSS already lives in memory. The same server also serves the page
without CORS.

It also serves `public/coach-audio/`, so the whole page can be opened at
http://127.0.0.1:8766/ without the Next dev server (and without CORS). Running it
against the dev server at :3001 works too: the clone endpoint allows any origin,
because nothing leaves the machine.

Setup, once:

    python3 -m venv ~/.cache/chillichess-coach-tts/moss-venv
    ~/.cache/chillichess-coach-tts/moss-venv/bin/pip install torch torchaudio transformers soundfile
    ~/.cache/chillichess-coach-tts/moss-venv/bin/python scripts/coach-tts-server.py

The model and its audio tokenizer download from the Hub on first run. `ffmpeg`
must be on PATH for the volume and speed controls.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import torch
from transformers import AutoModelForCausalLM

CHECKPOINT = 'nimaaaAI/MOSS-TTS-Nano-Persian'
TOKENIZER = 'OpenMOSS-Team/MOSS-Audio-Tokenizer-Nano'
# The model was trained on short utterances; a long reference is mostly room noise.
REFERENCE_SECONDS = 8
MAX_TEXT = 400
MAX_FRAMES = 300

model = None
voice_lock = threading.Lock()
voices = {}
kelly = None


def load_model() -> None:
    global model, kelly
    model = AutoModelForCausalLM.from_pretrained(CHECKPOINT, trust_remote_code=True)
    model.to(device=torch.device('cpu'), dtype=torch.float32)
    if hasattr(model, '_set_attention_implementation'):
        model._set_attention_implementation('eager')
    model.eval()
    # The Persian VITS voices are self-contained: espeak phonemizes the text and
    # the checkpoint speaks it. No reference clip, so the recording above is only
    # for MOSS. KELLY_* point at the downloaded checkpoint and config.
    kelly = os.environ.get('VITS_CHECKPOINT')
    if kelly and os.environ.get('VITS_CONFIG'):
        from TTS.utils.synthesizer import Synthesizer
        voices['/vits'] = Synthesizer(kelly, os.environ['VITS_CONFIG'])


def speak_with(text: str, reference: bytes, volume_db: float, speed: float, seed: int) -> bytes:
    """One clone: the reference clip in, the sentence in that voice out, as WAV."""
    with tempfile.TemporaryDirectory() as work:
        raw_ref = Path(work) / 'ref.wav'
        raw_ref.write_bytes(reference)
        ref = Path(work) / 'ref-trim.wav'
        subprocess.run(
            ['ffmpeg', '-y', '-loglevel', 'error', '-t', str(REFERENCE_SECONDS),
             '-i', str(raw_ref), '-ac', '1', '-ar', '48000', str(ref)],
            check=True,
        )
        out = Path(work) / 'out.wav'
        with voice_lock:
            torch.manual_seed(seed)
            model.inference(
                text=text[:MAX_TEXT],
                output_audio_path=str(out),
                mode='voice_clone',
                prompt_audio_path=str(ref),
                audio_tokenizer_type='moss-audio-tokenizer-nano',
                audio_tokenizer_pretrained_name_or_path=TOKENIZER,
                text_tokenizer_path=CHECKPOINT,
                device=torch.device('cpu'),
                max_new_frames=MAX_FRAMES,
                do_sample=True,
                use_kv_cache=True,
            )
        final = Path(work) / 'final.wav'
        subprocess.run(
            ['ffmpeg', '-y', '-loglevel', 'error', '-i', str(out),
             '-af', f'volume={volume_db}dB,atempo={speed:.2f},loudnorm=I=-18:TP=-2:LRA=9',
             '-ac', '1', '-ar', '48000', str(final)],
            check=True,
        )
        return final.read_bytes()


class Handler(BaseHTTPRequestHandler):
    root = Path('public/coach-audio').resolve()

    def log_message(self, format: str, *args: object) -> None:
        print(f'{self.address_string()} {format % args}')

    def cors(self) -> None:
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', 'content-type')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')

    def do_OPTIONS(self) -> None:  # noqa: N802 - the http.server name
        self.send_response(204)
        self.cors()
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        path = self.path.split('?')[0]
        if path == '/':
            path = '/index.html'
        target = (self.root / path.lstrip('/')).resolve()
        if self.root not in target.parents and target != self.root or not target.is_file():
            self.send_response(404)
            self.cors()
            self.end_headers()
            return
        body = target.read_bytes()
        self.send_response(200)
        self.cors()
        self.send_header('Content-Type', {
            '.html': 'text/html; charset=utf-8',
            '.m4a': 'audio/mp4',
            '.json': 'application/json; charset=utf-8',
        }.get(target.suffix, 'application/octet-stream'))
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:  # noqa: N802
        if self.path.split('?')[0] != '/clone':
            self.send_response(404)
            self.cors()
            self.end_headers()
            return
        try:
            length = int(self.headers.get('Content-Length') or '0')
            payload = json.loads(self.rfile.read(length))
            text = str(payload.get('text') or '').strip()
            volume_db = float(payload.get('volumeDb', 0))
            speed = min(1.3, max(0.7, float(payload.get('speed', 1))))
            seed = int(payload.get('seed', 42))
            if self.path.split('?')[0] == '/vits' and '/vits' in voices:
                wav = None
                with voice_lock:
                    wav = voices['/vits'].tts(text)
                with tempfile.TemporaryDirectory() as work:
                    raw = Path(work) / 'raw.wav'
                    import soundfile
                    soundfile.write(raw, wav, voices['/vits'].tts_config.audio['sample_rate'])
                    final = Path(work) / 'final.wav'
                    subprocess.run(
                        ['ffmpeg', '-y', '-loglevel', 'error', '-i', str(raw),
                         '-af', f'volume={volume_db}dB,atempo={speed:.2f},loudnorm=I=-18:TP=-2:LRA=9',
                         '-ac', '1', '-ar', '48000', str(final)],
                        check=True,
                    )
                    audio = final.read_bytes()
            else:
                reference = bytes.fromhex(str(payload.get('reference') or ''))
                if not text or not reference:
                    raise ValueError('متن یا صدای مرجع خالی است')
                audio = speak_with(text, reference, volume_db, speed, seed)
        except Exception as cause:  # answered rather than dropped: the page shows it
            message = json.dumps({'error': str(cause)}, ensure_ascii=False).encode()
            self.send_response(500)
            self.cors()
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(message)))
            self.end_headers()
            self.wfile.write(message)
            return
        self.send_response(200)
        self.cors()
        self.send_header('Content-Type', 'audio/wav')
        self.send_header('Content-Length', str(len(audio)))
        self.end_headers()
        self.wfile.write(audio)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8766)
    parser.add_argument('--root', default=None, help='the folder the page is in')
    args = parser.parse_args()
    if args.root:
        Handler.root = Path(args.root).resolve()
    print('در حال بارگذاری مدل…')
    load_model()
    server = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    print(f'آماده: http://127.0.0.1:{args.port}/')
    server.serve_forever()


if __name__ == '__main__':
    main()
