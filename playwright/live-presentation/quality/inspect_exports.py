"""Check slides-only PDF renders against the saved Web scenes. No providers or app requests."""
import argparse
from collections import Counter
import csv
import json
import math
from pathlib import Path
import re
import subprocess
import sys
import unicodedata
import xml.etree.ElementTree as ET

from benchmark import GROUPS


def tokens(parts):
    # Compare multiplicity on each page. Physical order can differ for columns and chart axes.
    text = unicodedata.normalize('NFKC', ' '.join(parts)).casefold()
    text = text.replace('−', '-')
    return Counter(re.findall(r'[+-]?\d+(?:,\d{3})*(?:\.\d+)?|[^\W\d]+|[%$€£¥÷]', text))


def expected(slide):
    for element in slide['elements']:
        kind = element['kind']
        if kind == 'text':
            yield element['text']
        elif kind == 'table':
            yield from element['columns']
            for row in element['rows']:
                yield from row
        elif kind == 'chart':
            yield element['unit']
            for item in element['items']:
                yield item['label']
                if element.get('labels'):
                    yield str(item['value'])


def inspect_pages(slides, xml):
    pages = ET.fromstring(xml).findall('.//{*}page')
    if not slides or len(pages) != len(slides):
        raise ValueError(f'Expected {len(slides)} slides, found {len(pages)} PDF pages')
    for index, (slide, page) in enumerate(zip(slides, pages), 1):
        width, height = (float(page.attrib[key]) for key in ('width', 'height'))
        if not (math.isfinite(width) and math.isfinite(height) and height > 0
                and abs(width / height - 16 / 9) < 0.01):
            raise ValueError(f'Unexpected PDF dimensions on page {index}')
        words = page.findall('.//{*}word')
        if not words or len(words) > 5000:
            raise ValueError(f'Unexpected text layer on page {index}')
        lost = tokens(expected(slide)) - tokens(w.text or '' for w in words)
        outside = collisions = 0
        boxes = []
        for word in words:
            x, y, right, bottom = bounds = tuple(
                float(word.attrib[key]) for key in ('xMin', 'yMin', 'xMax', 'yMax')
            )
            if not (all(map(math.isfinite, bounds)) and x <= right and y <= bottom):
                raise ValueError(f'Invalid word geometry on page {index}')
            outside += int(x < -0.5 or y < -0.5 or right > width + 0.5 or bottom > height + 0.5)
            # Adjacent lines can share font leading. Count only substantial box intersections.
            for a, b, c, d in boxes:
                dx, dy = min(right, c) - max(x, a), min(bottom, d) - max(y, b)
                if dx > 1 and dy > 0.32 * min(bottom - y, d - b):
                    collisions += 1
            boxes.append(bounds)
        yield index, len(words), sum(lost.values()), outside, collisions


def inspect_deck(deck, pdf):
    if not deck.is_file() or not pdf.is_file():
        raise ValueError(f'Missing PPTX or PDF for {deck.parent.name}/{deck.stem}')
    scene = json.loads((deck.with_suffix('') / 'scene.json').read_text())
    result = subprocess.run(
        ['pdftotext', '-bbox-layout', str(pdf.resolve()), '-'],
        capture_output=True, check=True, timeout=60,
    )
    return inspect_pages(scene['slides'], result.stdout)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', type=Path)
    parser.add_argument('--group', choices=GROUPS, action='append')
    parser.add_argument('--pdf-dir', type=Path, help='Flat directory of GROUP-CASE.pdf renders')
    args = parser.parse_args()
    writer = csv.writer(sys.stdout)
    writer.writerow(['Group', 'Case', 'Slide', 'Words', 'Missing tokens', 'Off page', 'Overlaps'])
    failed = False
    for group in args.group or GROUPS:
        for number in range(1, 11):
            key = f'{number:02}'
            deck = args.stage / group / f'{key}.pptx'
            pdf = args.pdf_dir / f'{group}-{key}.pdf' if args.pdf_dir else deck.with_suffix('.pdf')
            for row in inspect_deck(deck, pdf):
                writer.writerow([group, key, *row])
                failed |= any(row[2:])
    return int(failed)


if __name__ == '__main__':
    sys.exit(main())
