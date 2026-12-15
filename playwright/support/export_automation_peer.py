"""Interleave the live Playwright and Flutter captures at the test's client switches."""
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from PIL import ImageFont


def label_text(text):
    # FFmpeg 6.1 drawtext with text shaping can drop one trailing glyph per
    # extra UTF-8 byte. Left-aligned captions can absorb that loss as spaces.
    return text + " " * (len(text.encode("utf-8")) - len(text))


def records(path):
    return [json.loads(line) for line in path.read_text().splitlines()]


def sections(folder, cues):
    cursor = cues[0]['at']
    end = cues[-1]['at']
    jobs = records(folder / 'desktop.jsonl')
    if not jobs:
        raise ValueError("No Desktop checkpoints")
    for job in jobs:
        if not (job['id'] == cues[0]['id'] and cursor <= job['start'] < job['end'] <= end):
            raise ValueError("Invalid checkpoint timing")
        if job['start'] - cursor > 400:
            yield ('web', cursor, job['start'])
        yield ('desktop', folder / 'desktop' / job['key'], None)
        cursor = job['end']
    if end - cursor > 400:
        yield ('web', cursor, end)


def flutter_input(folder, sequence):
    frames = records(folder / 'frames.jsonl')
    captions = []
    duration = 0
    with sequence.open('w') as handle:
        for frame in frames:
            name = frame['file']
            if not name.endswith('.png') or not name[:-4].isdigit():
                raise ValueError('Invalid frame name')
            path = str((folder / name).resolve()).replace("'", "'\\''")
            handle.write(f"file '{path}'\nduration {frame['seconds']}\n")
            if not captions or captions[-1][1] != frame['caption']:
                captions.append((duration, frame['caption']))
            duration += frame['seconds']
        handle.write(f"file '{path}'\n")
    return captions


def export_pair(recording, output, title, font_dir, cues, start):
    chunks = list(sections(recording, cues))
    command = ['ffmpeg', '-loglevel', 'error', '-y', '-filter_complex_threads', '1']
    graph = []
    font = font_dir / 'DejaVuSans.ttf'
    bold = font_dir / 'DejaVuSans-Bold.ttf'
    with TemporaryDirectory() as tmp:
        for index, (client, a, b) in enumerate(chunks):
            command.extend(['-threads', '1'])
            web = client == 'web'
            if web:
                offset = start + (a - cues[0]['at']) / 1000
                duration = (b - a) / 1000
                command.extend(['-ss', str(offset), '-t', str(duration), '-i', recording / 'video.webm'])
                captions = [(max(0, (c['at'] - a) / 1000), c['caption'])
                            for c, n in zip(cues, cues[1:]) if n['at'] > a and c['at'] < b]
                filters = ['fps=15']
            else:
                sequence = Path(tmp) / f'{index}.txt'
                captions = flutter_input(a, sequence)
                command.extend(['-f', 'concat', '-safe', '0', '-i', sequence])
                filters = ['fps=15', 'scale=-2:900', 'pad=1440:900:(ow-iw)/2:0:color=0xEDF0F6']
            filters.extend(['setsar=1', 'format=yuv420p', 'pad=1440:1026:0:0:color=0x102337'])
            accent = '0x74E3CE' if web else '0xA5BEFF'
            platform = 'WEB   /   PLAYWRIGHT' if web else 'DESKTOP   /   FLUTTER'
            label = Path(tmp) / f'{index}-label'
            label.write_text(label_text(f"{cues[0]['id']:02d}    /    {title}"), encoding="utf-8")
            filters.extend([
                f'drawbox=0:900:{round(1440*(index+1)/len(chunks))}:5:{accent}:fill',
                f'drawtext=fontfile={bold}:textfile={label}:expansion=none:fontsize=21:fontcolor={accent}:x=40:y=920',
                f"drawtext=fontfile={bold}:text='{platform}':fontsize=19:fontcolor={accent}:x=w-tw-40:y=920",
            ])
            speed = 'PTS-STARTPTS'
            for i, (begin, line) in enumerate(captions):
                last = i + 1 == len(captions)
                condition = f'gte(t,{begin})'
                if not last:
                    condition += f'*lt(t,{captions[i+1][0]})'
                if web:
                    length = (duration if last else captions[i+1][0]) - begin
                    if length > 7:
                        speed += f'-0.78*clip(T-{begin+3},0,{length-5})/TB'
                path = Path(tmp) / f'{index}-{i}'
                path.write_text(label_text(line), encoding="utf-8")
                size = 30
                while ImageFont.truetype(str(font), size).getlength(line) > 1350:
                    size -= 1
                filters.append(f"drawtext=fontfile={font}:textfile={path}:expansion=none:fontsize={size}:"
                               f"fontcolor=white:x=40:y=963:enable='{condition}'")
            filters.extend([f"setpts='{speed}'", 'fps=15'])
            if index == len(chunks) - 1:
                filters.append('tpad=stop_mode=clone:stop_duration=1.5')
            graph.append(f'[{index}:v]' + ','.join(filters) + f'[clip{index}]')
        inputs = ''.join(f'[clip{i}]' for i in range(len(chunks)))
        graph.append(f'{inputs}concat=n={len(chunks)}:v=1:a=0[out]')
        subprocess.run(command + [
            '-filter_complex', ';'.join(graph), '-map', '[out]', '-an', '-c:v', 'libx264',
            '-preset', 'veryfast', '-crf', '18', '-threads', '2', '-pix_fmt', 'yuv420p',
            '-movflags', '+faststart', output,
        ], check=True)
