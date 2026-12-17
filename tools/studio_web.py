"""Package the Studio app for the public website. No private data inputs."""
import argparse
import hashlib
import json
import re
import shutil
from pathlib import Path


def package(app, catalog, target):
    if target.exists():
        raise FileExistsError(target)
    tracks = json.loads((catalog / 'catalog.json').read_text())
    if not tracks or not all(set(t) == {'id', 'title', 'date', 'seconds'} and
                             re.fullmatch(r'p\d{8}-\d{3}', t['id']) for t in tracks):
        raise ValueError('Expected the public Music index')
    target.mkdir(parents=True)
    shutil.copyfile(app.parent / 'sw.js', target.parent / 'sw.js')
    for sub in ['engine', 'img', 'vendor', 'waves']:
        (target / sub).mkdir()
    for name in ['base.css', 'tokens.css', 'studio.css', 'studio.js', 'sw.js', 'player.js', 'monitor.js', 'live.js', 'mixing.js', 'pads.js', 'live.css', 'tour.js', 'account.js', 'install.js',
                 'vendor/qrcode.js', 'engine/engine.js', 'engine/worklet.js', 'engine/mixspec.js',
                 'engine/empi_studio_engine.wasm']:
        shutil.copyfile(app / name, target / name)
    for src in (app / 'img').glob('*.png'):
        shutil.copyfile(src, target / 'img' / src.name)
    manifest = json.loads((app / 'manifest.webmanifest').read_text())
    description = 'Listen to EMPI Beats, explore the recordings and open EMPI’s Listen Room.'
    manifest['description'] = description
    (target / 'manifest.webmanifest').write_text(json.dumps(manifest, ensure_ascii=False))
    page = (app / 'index.html').read_text()
    page = page.replace('<html lang="en">', '<html lang="en" data-listening>')
    if 'data-listening' not in page:
        raise ValueError('Listener entry missing')
    page = re.sub(r'<meta name="description" content="[^"]*">', '<meta name="description" content="'+description+'">', page)
    page = page.replace('<title>EMPI’s Studio</title>', '<title>EMPI’s Studio · EMPI Beats</title>')
    (target / 'index.html').write_text(page)
    shutil.copyfile(catalog / 'catalog.json', target / 'catalog.json')
    for t in tracks:
        rel = Path('waves') / (t['id'] + '.json')
        wave = json.loads((catalog / rel).read_text())
        if set(wave) != {'step', 'seconds', 'peaks'} or len(wave['peaks']) > 1080:
            raise ValueError('Unexpected waveform')
        shutil.copyfile(catalog / rel, target / rel)
    files = [p for p in target.rglob('*') if p.is_file()]
    print(len(tracks), 'public recordings,', sum(p.stat().st_size for p in files), 'bytes total')
    print('Index SHA-256', hashlib.sha256((target / 'index.html').read_bytes()).hexdigest())


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('catalog', type=Path)
    parser.add_argument('target', type=Path)
    args = parser.parse_args()
    package(Path(__file__).resolve().parents[1] / 'static/studio-app', args.catalog, args.target)
