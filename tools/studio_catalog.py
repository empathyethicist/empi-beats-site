"""Build a small listener catalog solely from the already-published Music pages.

The public build never takes the review, project, stems or guest directories.
Reuse the exact streaming MP3s. Only the selected recording needs its waveform.
"""
import argparse
import array
import base64
import math
import subprocess
import sys
import datetime as dt
import hashlib
import html
import json
import re
from pathlib import Path

ID = re.compile(r'p\d{8}-\d{3}')


def field(body, pattern):
    result = re.search(pattern, body, re.I)
    if result is None:
        raise ValueError(f'Missing field {pattern}')
    return html.unescape(result[1]).strip()


def entries(root):
    rows = []
    for page in sorted((root / 'music').glob('*/index.html'), reverse=True):
        name = page.parent.name
        if not ID.fullmatch(name):
            continue
        body = page.read_text(encoding='utf-8')
        audio = f'/audio/{name}.mp3'
        if audio not in re.findall(r'<source\s+src="?([^"\s>]+)"?', body):
            raise ValueError('Public source mismatch for ' + name)
        file = root / audio[1:]
        if not file.is_file() or file.is_symlink() or file.resolve().parent != root.resolve() / 'audio':
            raise ValueError('Missing released track ' + name)
        title = field(body, r'<h1>([^<]+)</h1>').rsplit(' · ', 1)[0]
        date = dt.datetime.strptime(field(body, r'<time>([^<]+)</time>'), '%B %d, %Y').date()
        rows.append({'id': name, 'title': title, 'date': date.isoformat()})
    if not rows:
        raise ValueError('No public Music pages')
    # Present one of each title before the remaining interpretations.
    first = {}
    versions = []
    for item in rows:
        if item['title'] in first:
            versions.append(item)
        else:
            first[item['title']] = item
    return list(first.values()) + versions


def waveform(file):
    # Use the decoded length (including the decoder's gapless trim). A version
    # gets a small peak display, never a second lossy audio encode.
    pcm = subprocess.check_output(['ffmpeg', '-v', 'error', '-nostdin', '-threads', '1',
        '-i', str(file), '-ac', '1', '-ar', '44100', '-f', 's16le', '-'])
    samples = array.array('h', pcm)
    if sys.byteorder != 'little':
        samples.byteswap()
    if not samples:
        raise ValueError('Empty recording ' + file.name)
    step = math.ceil(len(samples) / 800)
    peaks = []
    for i in range(0, len(samples), step):
        part = samples[i:i+step]
        peaks.append(max(max(part), -min(part)))
    scale = max(1, max(peaks))
    levels = bytes(round(255 * p / scale) for p in peaks)
    return {'seconds': round(len(samples)/44100, 6), 'step': step/44100,
            'peaks': base64.b64encode(levels).decode()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--waves', type=Path, help='Per-recording waveforms served on demand')
    args = parser.parse_args()
    rows = entries(args.root)
    if args.waves:
        args.waves.mkdir(exist_ok=True)
        for row in rows:
            stem = row['id']
            wave = waveform(args.root / 'audio' / (stem + '.mp3'))
            row['seconds'] = round(wave['seconds'], 2)
            (args.waves / (stem + '.json')).write_text(json.dumps(wave, separators=(',', ':')))
    data = json.dumps(rows, ensure_ascii=False, separators=(',', ':')).encode()
    args.output.write_bytes(data)
    print(f'{len(rows)} recordings, {len(data)} bytes, {hashlib.sha256(data).hexdigest()}')


if __name__ == '__main__':
    main()
