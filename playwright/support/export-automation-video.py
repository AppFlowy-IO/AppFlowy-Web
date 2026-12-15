"""Export a Playwright walkthrough directory as an annotated MP4 with FFmpeg."""
import argparse
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory


from export_automation_peer import export_pair, label_text


def export(recording, output, title, font_dir):
    cues = [json.loads(line) for line in (recording / "walkthrough.jsonl").read_text().splitlines()]
    if len(cues) < 3 or "caption" in cues[-1]:
        raise ValueError("Missing the final page-close marker")
    video = recording / "video.webm"
    duration = float(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video,
    ]))
    # Only the browser interaction belongs in the export. Drop all account and fixture setup.
    times = [(cue["at"] - cues[0]["at"]) / 1000 for cue in cues]
    start = duration - times[-1]
    if start < 0:
        raise ValueError("Video is shorter than its cues")
    if (recording / "desktop.jsonl").is_file():
        return export_pair(recording, output, title, font_dir, cues, start)
    filters = ["fps=15", "pad=iw:ih+126:0:0:color=0x102337"]
    pts = "PTS-STARTPTS"
    with TemporaryDirectory() as folder:
        def label(line, content, y, color, size, bold=False, when="1", x="40"):
            path = Path(folder) / line
            path.write_text(label_text(content), encoding="utf-8")
            font = font_dir / ("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf")
            filters.append(
                f"drawtext=fontfile={font}:textfile={path}:expansion=none:fontsize={size}:"
                f"fontcolor={color}:x={x}:y={y}:enable='{when}'"
            )

        count = len(cues) - 1
        label("title", f"AUTOMATION  {cues[0]['id']:02d}    /    {title}", 920, "0x74E3CE", 20, True)
        for index, cue in enumerate(cues[:-1]):
            first, last = times[index:index + 2]
            when = f"gte(t,{first})*lt(t,{last})"
            # Accelerate the middle of long waits. Retain the beginning and result at normal speed.
            if last - first > 7:
                pts += f"-0.78*clip(T-{first + 3},0,{last - first - 5})/TB"
            width = round(1440 * (index + 1) / count)
            filters.append(f"drawbox=0:900:{width}:5:0x49D2BC:fill:enable='{when}'")
            label(f"step{index}", f"STEP  {index + 1} / {count}", 920, "0xBDCDDC", 19, True, when, "w-tw-40")
            caption = cue["caption"]
            # Fit on one line using the font's actual text metrics.
            from PIL import ImageFont
            size = 30
            while ImageFont.truetype(str(font_dir / "DejaVuSans.ttf"), size).getlength(caption) > 1352:
                size -= 1
            label(f"caption{index}", caption, 963, "white", size, when=when)
        filters.extend([f"setpts='{pts}'", "fps=15", "tpad=stop_mode=clone:stop_duration=2.4"])
        subprocess.run([
            "ffmpeg", "-v", "error", "-y", "-threads", "2", "-filter_threads", "1",
            "-ss", str(start), "-i", video, "-vf", ",".join(filters), "-an", "-c:v", "libx264",
            "-preset", "veryfast", "-crf", "18", "-threads", "2", "-pix_fmt", "yuv420p",
            "-movflags", "+faststart", output,
        ], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("title")
    parser.add_argument("--font-dir", type=Path, default=Path("/usr/share/fonts/truetype/dejavu"))
    args = parser.parse_args()
    export(args.recording, args.output, args.title, args.font_dir)
