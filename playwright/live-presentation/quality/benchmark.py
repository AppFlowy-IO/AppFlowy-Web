"""Prepare verified cases offline or compare two completed private runs. No network access."""
import argparse
import csv
import hashlib
import json
import re
from pathlib import Path
import secrets
import shutil
import unicodedata
import zipfile

TEMPLATE = 'Consulting-Strategy-Template.pptx'
GROUPS = ('fixed-ai', 'fixed-template', 'auto-ai', 'auto-template')


def source_figures(blocks):
    """Read numeric tokens only from visible blocks and table cells, as in client.tsx."""
    def visible(items):
        for block in items:
            yield block.get('text', '')
            semantic = block.get('semantic')
            table = semantic.get('table') if isinstance(semantic, dict) else None
            if isinstance(table, dict):
                for row in table.get('rows', []):
                    for cell in row.get('cells', []):
                        yield cell.get('text', '')
            yield from visible(block.get('children', []))
    number = re.compile(r'(?<![\d.+-])[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?')
    return {value.replace(',', '').removeprefix('+') for text in visible(blocks)
            for value in number.findall(unicodedata.normalize('NFKC', text).replace('−', '-'))}


def anchor_value(anchor, html):
    value = unicodedata.normalize('NFKC', anchor).replace('−', '-').removeprefix('+')
    if value.isdigit() and re.search(r'[$€£¥]\s*' + value + r',000(?!\d|\.\d)', html):
        return value + '000'
    return value.replace(',', '')


def sha(data):
    return hashlib.sha256(data).hexdigest()


def prepare(archive, out):
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    tasks = []
    with zipfile.ZipFile(archive) as kit:
        def read(name):
            path = 'PPT-Before-After/' + name
            if kit.getinfo(path).file_size > 16 * 1024 * 1024:
                raise ValueError(f'Oversized input {name}')
            return kit.read(path)
        cases = json.loads(read('cases.json'))
        if sorted(cases) != [f'{n:02}' for n in range(1, 11)]:
            raise ValueError('Expected ten numbered cases')
        template = read(TEMPLATE)
        (out / TEMPLATE).write_bytes(template)
        (out / 'scorecard.csv').write_bytes(read('scorecard.csv'))
        for group in GROUPS:
            mode, design = group.split('-')
            for key, case in cases.items():
                prefix = f'inputs/{mode}/{key}/'
                request = json.loads(read(prefix + 'request.json'))
                html = read(prefix + 'source.html')
                instructions = request['instructions']
                count = request['slide_count']
                if (request['case_id'] != key or request['allow_web_search'] is not False
                        or count != (6 if mode == 'fixed' else None)
                        or request['slide_count_mode'] != ('preset' if mode == 'fixed' else 'auto')
                        or sha(html) != request['source_sha256']
                        or sha(instructions.encode()) != request['instructions_sha256']
                        or (mode == 'auto' and 'six-slide' in html.decode().lower())):
                    raise ValueError(f'Input mismatch for {group}/{key}')
                # Validate the kit before translating its retired preset into a Web brief.
                if count:
                    instructions += f'\nCreate exactly {count} slides in total.'
                tasks.append({
                    'group': group, 'key': key, 'title': request['title'],
                    'html': html.decode(), 'sourceHash': sha(html),
                    'instructionHash': sha(instructions.encode()),
                    'anchors': case['numbers'], 'check': case['check'],
                    'options': {
                        'designMode': 'auto' if design == 'ai' else 'template',
                        'instructions': instructions, 'instructionsEnabled': True,
                        'audience': request['audience'], 'preconfigure': True,
                        'allowWebSearch': False, 'includeProperties': False, 'reviewOutline': False,
                    },
                })
    (out / 'matrix.json').write_text(json.dumps({
        'kitHash': sha(archive.read_bytes()), 'templateHash': sha(template), 'tasks': tasks,
    }, ensure_ascii=False, indent=2))
    print(f'Verified {len(tasks)} cases per release. No generations were submitted.')


def compare(root, astra=None, *, direct_astra=None, astra_appflowy=False):
    """Create blind slide-image pairs, keeping identities and diagnostics outside review/."""
    matrix = (root / 'matrix.json').read_bytes()
    tasks = json.loads(matrix)['tasks']
    expected = {(group, f'{n:02}') for group in GROUPS for n in range(1, 11)}
    if len(tasks) != 40 or {(t['group'], t['key']) for t in tasks} != expected:
        raise ValueError('Incomplete matrix')
    if astra and direct_astra:
        raise ValueError('Choose either a historical or a fresh direct Astra reference')
    stages = ['before', 'after']
    if astra_appflowy:
        stages.append('astra-appflowy')
    templates = {}
    for stage in stages:
        if stage != 'astra-appflowy':
            path = root / stage / 'template.json'
            template = json.loads(path.read_text()) if path.is_file() else None
            if (not isinstance(template, dict) or not isinstance(template.get('id'), str)
                    or not template['id'] or type(template.get('version')) is not int or template['version'] < 1):
                raise ValueError(f'Missing or invalid approved template for {stage}')
            templates[stage] = template
        build = json.loads((root / stage / 'builds.json').read_text())
        if not build['builds'] or not build['workspace'] or build['kit'] != sha(matrix):
            raise ValueError(f'Matrix or build mismatch for {stage}')
    rows = []
    measurements = []
    jobs = set()
    for task in tasks:
        group, key = task['group'], task['key']
        pair = []
        for stage in stages:
            if stage == 'astra-appflowy' and group != 'fixed-ai':
                continue
            batch = root / stage / group
            folder = batch / key
            result = json.loads((folder / 'result.json').read_text())
            job = result['job']
            export = result['exportJob']
            opts = result['request']['options']
            source = json.loads((folder / 'source.json').read_text())
            figures = source_figures(source.get('blocks', []))
            if not all(anchor_value(a, task['html']) in figures for a in task['anchors']):
                raise ValueError(f'Missing numeric source anchor for {stage}/{group}/{key}')
            plan = json.loads((folder / 'plan.json').read_text())
            fixed = group.startswith('fixed')
            legacy_preset = fixed and task['options'].get('slideCountMode') == 'fixed'
            if (not job['id'] or not export['id'] or job['id'] == export['id']
                    or jobs.intersection([job['id'], export['id']]) or not job['resultVersion']
                    or not job['artifactId'] or job['sourceRevision'] != source['revision']
                    or result['sourceHash'] != task['sourceHash']
                    or opts['slideCount'] != (6 if legacy_preset else None)
                    or opts['slideCountMode'] != ('preset' if legacy_preset else 'auto')
                    or opts['allowWebSearch'] or opts['reviewOutline']
                    or opts['design'] != task['options']['designMode']
                    or opts['audience'] != task['options']['audience']
                    or sha(opts['instructions'].encode()) != task['instructionHash']
                    or result['instructionHash'] != task['instructionHash']
                    or result['reopened'] is not True or job['state'] != 'succeeded'
                    or result['exportJob']['state'] != 'succeeded'):
                raise ValueError(f'Invalid or reused job for {stage}/{group}/{key}')
            if (export.get('artifactId') != job['artifactId']
                    or export.get('sourceRevision') != job['sourceRevision']):
                raise ValueError(f'Export does not match generation for {stage}/{group}/{key}')
            jobs.update([job['id'], export['id']])
            pptx = batch / f'{key}.pptx'
            captured = json.loads((folder / 'scene.json').read_text())
            submitted = result['request'].get('style')
            if group.endswith('template'):
                if not all(ref == templates[stage] for ref in (submitted, captured.get('style'), result.get('style'))):
                    raise ValueError(f'Approved template mismatch for {stage}/{group}/{key}')
            elif submitted is not None:
                raise ValueError(f'Unexpected template for {stage}/{group}/{key}')
            scene = captured['slides']
            slides = len(scene)
            with zipfile.ZipFile(pptx) as package:
                parts = [name for name in package.namelist() if re.fullmatch(r'ppt/slides/slide[0-9]+\.xml', name)]
                if package.testzip() is not None or sorted(parts) != sorted(
                        f'ppt/slides/slide{n + 1}.xml' for n in range(slides)):
                    raise ValueError(f'Corrupt or incomplete export {pptx}')
            shots = sorted(folder.glob('slide-*.png'))
            if (not slides or [s['id'] for s in plan['slides']] != [s['id'] for s in scene]
                    or [path.name for path in shots] != [f'slide-{i+1:03}.png' for i in range(slides)]
                    or (fixed and slides != 6)):
                raise ValueError(f'Preview count mismatch for {pptx}')
            thumbs = sorted(folder.glob('thumbnail-*.png'))
            if ([f.name for f in thumbs] != [f'thumbnail-{i+1:03}.png' for i in range(slides)]
                    or any(f.stat().st_size == 0 for f in shots + thumbs)):
                raise ValueError(f'Empty or missing screenshot for {pptx}')
            # Separate service counters from confirmed charges. A status delta may include
            # other requests in the workspace and cannot establish the billed amount.
            usage = result['usage']
            if len(usage) != 4 or job['kind'] != 'slides' or export['kind'] != 'export':
                raise ValueError(f'Missing usage snapshots or invalid job type for {pptx}')
            measurements.append({
                'release': stage, 'group': group, 'case': key, 'slides': slides,
                'generation job': job['id'], 'export job': export['id'],
                'generation ms': result['generatedMs'], 'total ms': result['elapsedMs'],
                'slide job units': job['committedUnits'], 'export job units': export['committedUnits'],
                'responses before': usage[0]['ai'].get('committed'),
                'responses after reopen': usage[-1]['ai'].get('committed'),
                'prompt version': result['promptBundleVersion'], 'checksum': result['compiledPromptChecksum'],
                'actual model': '', 'fallback': '', 'billed amount': '', 'currency': '', 'receipt': '',
            })
            pair.append((stage, shots, result))
        reference = direct_astra or astra
        if reference and group == 'fixed-ai':
            slides = [reference / key / f'slide-{i:03}.png' for i in range(1, 7)]
            if not all(image.is_file() and image.stat().st_size for image in slides):
                raise ValueError(f'Expected six rendered reference slides for {key}')
            pair.append(('direct-astra' if direct_astra else 'historical-astra', slides, None))
        secrets.SystemRandom().shuffle(pair)
        rows.append((task, pair))
    blind = root / 'review'
    blind.mkdir(mode=0o700, exist_ok=False)
    with (root / 'timing-usage.csv').open('x', newline='') as output:
        writer = csv.DictWriter(output, fieldnames=list(measurements[0]))
        writer.writeheader()
        writer.writerows(measurements)
    with (root / 'private-key.csv').open('x', newline='') as private, (blind / 'ratings.csv').open('x', newline='') as ratings:
        keyfile, score = csv.writer(private), csv.writer(ratings)
        keyfile.writerow(['group', 'case', 'side', 'release', 'source revision', 'job', 'elapsed ms', 'export job'])
        score.writerow(['group', 'case', 'side', 'check', 'anchors', 'verified anchors', 'meaning', 'clarity',
                        'no clipping or overlap', 'design', 'supported exhibits', 'critical checks', 'findings'])
        for task, pair in rows:
            group, key = task['group'], task['key']
            for side, (stage, shots, result) in zip('ABCD', pair):
                folder = blind / group / key / side
                folder.mkdir(parents=True)
                for shot in shots:
                    shutil.copyfile(shot, folder / shot.name)
                    small = shot.with_name(shot.name.replace('slide-', 'thumbnail-'))
                    # Do not identify the historical side by the absence of a thumbnail.
                    if len(pair) == 2:
                        shutil.copyfile(small, folder / small.name)
                details = ['', '', '', '']
                if result:
                    job = result['job']
                    details = [job['sourceRevision'], job['id'], result['elapsedMs'], result['exportJob']['id']]
                keyfile.writerow([group, key, side, stage, *details])
                score.writerow([group, key, side, task['check'], ' / '.join(task['anchors'])] + [''] * 8)
    print('Prepared 40 blind comparisons. Complete ratings before opening private-key.csv.')



def score_pairs(root):
    """Join independent visual ratings to job evidence. Office and access checks remain manual."""
    def read(file):
        with file.open(newline='', encoding='utf-8-sig') as handle:
            return list(csv.DictReader(handle))

    def side(row):
        return row['group'], row['case'], row['side']

    key = read(root / 'private-key.csv')
    ratings = read(root / 'review/ratings.csv')
    by_side = {side(row): row for row in ratings}
    if (len(key) != len(ratings) or len(by_side) != len(ratings)
            or set(by_side) != {side(k) for k in key}):
        raise ValueError('Missing or duplicate review sides')

    pairs = {}
    for identity in key:
        group, case, _ = side(identity)
        row = by_side[side(identity)]
        for column in ['meaning', 'no clipping or overlap', 'supported exhibits', 'critical checks']:
            if row[column] not in ('pass', 'fail'):
                raise ValueError(f'Enter pass or fail for {side(row)} {column}')
        for column, limits in [('verified anchors', '0123'), ('clarity', '12345'), ('design', '12345')]:
            if len(row[column]) != 1 or row[column] not in limits:
                raise ValueError(f'Invalid {side(row)} {column}')
        pair = pairs.setdefault((group, case), {})
        if identity['release'] in pair:
            raise ValueError('Duplicate release in the private review key')
        pair[identity['release']] = (identity, row)

    cards = read(root / 'scorecard.csv')
    if len(cards) != 40 or len(pairs) != 40:
        raise ValueError('Expected 40 scored pairs')
    totals = {group: 0 for group in GROUPS}
    compared = matched = blocks = 0
    models = []
    reference_kind = None
    seen = set()
    for card in cards:
        design = {'Let AI choose': 'ai', 'Import template': 'template'}[card['Design']]
        mode = {'6': 'fixed', 'Auto': 'auto'}[card['Count']]
        group = mode + '-' + design
        case = card['Case']
        if (group, case) in seen:
            raise ValueError('Duplicate scorecard row')
        seen.add((group, case))
        pair = pairs[(group, case)]
        for release in ['before', 'after']:
            identity, row = pair[release]
            card[release.title() + ' revision/job'] = identity['source revision'] + '/' + identity['job']
            card[release.title() + ' findings'] = row['findings']
        after = pair['after'][1]
        totals[group] += int(after['verified anchors'])
        issues = [field for field in ['meaning', 'no clipping or overlap', 'supported exhibits', 'critical checks']
                  if after[field] == 'fail']
        if after['verified anchors'] != '3':
            issues.append('missing or incorrect anchor')
        if issues:
            blocks += 1
        card['Outcome'] = 'Block — ' + ', '.join(issues) if issues else 'Pending Office and access review'
        card['Evidence link'] = f'after/{group}/{case}/result.json'
        if group == 'fixed-ai':
            for release, (identity, rating) in pair.items():
                models.append({
                    'case': case, 'release': release, 'job': identity['job'],
                    'clarity': rating['clarity'], 'design': rating['design'],
                    'verified anchors': rating['verified anchors'], 'findings': rating['findings'],
                })
            for direct in ('historical-astra', 'direct-astra'):
                if direct in pair:
                    reference_kind = direct
                    reference = pair[direct][1]
                    compared += 1
                    if all(int(after[axis]) >= int(reference[axis]) for axis in ['clarity', 'design']):
                        matched += 1

    with (root / 'model-comparison.csv').open('x', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=list(models[0]))
        writer.writeheader()
        writer.writerows(sorted(models, key=lambda row: (row['case'], row['release'])))

    with (root / 'scored-pairs.csv').open('x', newline='') as handle:
        writer = csv.DictWriter(handle, fieldnames=list(cards[0]))
        writer.writeheader()
        writer.writerows(cards)
    summary = {'candidateAnchors': totals, 'blockedPairs': blocks, 'astraComparisons': compared,
               'reference': reference_kind, 'matchedBothCriteria': matched, 'releaseReview': 'pending'}
    print(json.dumps(summary, indent=2))
    return summary

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    command = parser.add_subparsers(dest='command', required=True)
    for name in ['prepare', 'compare', 'score']:
        sub = command.add_parser(name)
        if name == 'prepare':
            sub.add_argument('archive', type=Path)
        if name == 'compare':
            reference = sub.add_mutually_exclusive_group()
            reference.add_argument('--astra', type=Path, help='Historical direct Astra renders from the kit')
            reference.add_argument('--direct-astra', type=Path, help='Fresh, separately verified direct Astra renders')
            sub.add_argument('--astra-appflowy', action='store_true', help='Include the ten Astra through AppFlowy jobs')
        sub.add_argument('directory', type=Path)
    args = parser.parse_args()
    if args.command == 'prepare':
        prepare(args.archive, args.directory)
    elif args.command == 'compare':
        compare(args.directory, args.astra, direct_astra=args.direct_astra, astra_appflowy=args.astra_appflowy)
    else:
        score_pairs(args.directory)
