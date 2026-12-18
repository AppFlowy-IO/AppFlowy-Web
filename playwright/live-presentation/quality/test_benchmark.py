"""Offline tests. Synthetic archives and screenshot markers never enter benchmark output."""
import csv
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

from benchmark import anchor_value, compare, GROUPS, score_pairs, sha, source_figures


class BenchmarkTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        tasks = []
        for group in GROUPS:
            for n in range(1, 11):
                key = f'{n:02}'
                options = {
                    'audience': 'board', 'instructions': 'show results' + ('\nCreate exactly 6 slides in total.' if group.startswith('fixed') else ''),
                    'designMode': 'auto' if group.endswith('-ai') else 'template',
                }
                tasks.append({
                    'group': group, 'key': key, 'sourceHash': 'hash',
                    'instructionHash': sha(options['instructions'].encode()), 'options': options,
                    'html': '12 items', 'anchors': ['12'], 'check': 'Review',
                })
                for release in ['before', 'after']:
                    self.case(release, group, key, options)
        matrix = json.dumps({'tasks': tasks}).encode()
        (self.root / 'matrix.json').write_bytes(matrix)
        for release in ['before', 'after']:
            (self.root / release / 'template.json').write_text(json.dumps({'id': release, 'version': 2}))
            (self.root / release / 'builds.json').write_text(json.dumps({
                'kit': sha(matrix), 'workspace': 'test', 'builds': release,
            }))

    def case(self, release, group, key, options):
        folder = self.root / release / group / key
        folder.mkdir(parents=True)
        job = f'{release}-{group}-{key}'
        fixed = group.startswith('fixed')
        slides = [{'id': str(i)} for i in range(6 if fixed else 4)]
        style = {'id': release, 'version': 2} if group.endswith('template') else None
        (folder / 'scene.json').write_text(json.dumps({'slides': slides, 'style': style}))
        (folder / 'plan.json').write_text(json.dumps({'slides': slides}))
        (folder / 'source.json').write_text(json.dumps({'revision': 'source', 'blocks': [{'text': '12 items'}]}))
        with zipfile.ZipFile(folder.parent / f'{key}.pptx', 'w') as archive:
            for i in range(1, len(slides) + 1):
                archive.writestr(f'ppt/slides/slide{i}.xml', '<slide/>')
                (folder / f'slide-{i:03}.png').write_bytes(b'marker')
                (folder / f'thumbnail-{i:03}.png').write_bytes(b'marker')
        (folder / 'result.json').write_text(json.dumps({
            'sourceHash': 'hash', 'instructionHash': sha(options['instructions'].encode()),
            'reopened': True, 'elapsedMs': 3, 'generatedMs': 2,
            'usage': [{'ai': {'committed': n}} for n in (0, 1, 1, 1)],
            'promptBundleVersion': 'test', 'compiledPromptChecksum': 'hash',
            'style': style, 'request': {'style': style, 'options': {
                **options, 'design': options['designMode'], 'slideCount': None,
                'slideCountMode': 'auto', 'allowWebSearch': False, 'reviewOutline': False,
            }},
            'job': {'id': job, 'state': 'succeeded', 'kind': 'slides', 'committedUnits': len(slides),
                    'artifactId': job, 'resultVersion': 1, 'sourceRevision': 'source'},
            'exportJob': {'id': job + '-export', 'state': 'succeeded', 'kind': 'export', 'committedUnits': 1,
                          'artifactId': job, 'sourceRevision': 'source'},
        }))

    def test_blind_review_has_no_results_or_job_ids(self):
        compare(self.root)
        review = self.root / 'review'
        with (review / 'ratings.csv').open() as file:
            rows = list(csv.DictReader(file))
        self.assertEqual(len(rows), 80)
        self.assertFalse(list(review.rglob('*.json')))
        self.assertNotIn('before-', str(rows))
        self.assertNotIn('after-', str(rows))
        self.assertEqual(len(list(review.rglob('*.png'))), 800)
        with (self.root / 'timing-usage.csv').open() as handle:
            jobs = list(csv.DictReader(handle))
        self.assertEqual(len(jobs), 80)
        self.assertEqual(jobs[0]['generation ms'], '2')
        self.assertTrue(all(row['billed amount'] == row['actual model'] == '' for row in jobs))

    def test_thousands_require_an_explicit_currency_amount_in_the_input(self):
        self.assertEqual(anchor_value('240', 'Shortfall $240,000.'), '240000')
        self.assertEqual(anchor_value('650', 'Price €650,000'), '650000')
        self.assertEqual(anchor_value('95', 'Goal 95%, budget $195,000'), '95')
        self.assertEqual(anchor_value('−1.2', 'Change −1.2%'), '-1.2')
        self.assertEqual(anchor_value('+1.2', 'Change +1.2%'), '1.2')

    def test_source_anchors_use_whole_numbers_from_visible_text_only(self):
        blocks = [{'id': 'block-12', 'text': '112 customers, 11.2% growth, −12 sales, -1.2% delta', 'children': [
            {'text': '1,200 units', 'semantic': {'table': {'rows': [
                {'cells': [{'text': '€650,000'}]}
            ]}}}
        ]}]
        self.assertEqual(source_figures(blocks), {'112', '11.2', '1200', '650000', '-12', '-1.2'})
        path = self.root / 'after/fixed-ai/01/source.json'
        path.write_text(json.dumps({'revision': 'source', 'blocks': blocks}))
        with self.assertRaisesRegex(ValueError, 'Missing numeric source anchor'):
            compare(self.root)

    def test_capture_must_use_the_approved_template_version(self):
        folder = self.root / 'after/fixed-template/02'
        for name, field in [('result', 'request'), ('result', 'style'), ('scene', 'style')]:
            path = folder / f'{name}.json'
            original = path.read_text()
            data = json.loads(original)
            if field == 'request':
                del data['request']['style']
            else:
                data['style']['version'] = 1
            path.write_text(json.dumps(data))
            with self.assertRaisesRegex(ValueError, 'Approved template mismatch'):
                compare(self.root)
            path.write_text(original)
        (self.root / 'after/template.json').unlink()
        with self.assertRaisesRegex(ValueError, 'approved template'):
            compare(self.root)
        self.assertFalse((self.root / 'review').exists())

    def test_swapped_export_receipts_are_rejected(self):
        paths = [self.root / 'after/fixed-ai' / case / 'result.json' for case in ('01', '02')]
        first, second = (json.loads(path.read_text()) for path in paths)
        first['exportJob'], second['exportJob'] = second['exportJob'], first['exportJob']
        for path, result in zip(paths, [first, second]):
            path.write_text(json.dumps(result))
        with self.assertRaisesRegex(ValueError, 'Export does not match generation'):
            compare(self.root)
        self.assertFalse((self.root / 'review').exists())

    def test_empty_thumbnail_rejected_before_pairing(self):
        (self.root / 'after/auto-ai/01/thumbnail-001.png').write_bytes(b'')
        with self.assertRaisesRegex(ValueError, 'Empty or missing screenshot'):
            compare(self.root)
        self.assertFalse((self.root / 'review').exists())

    def test_reused_job_rejected_before_writing_blind_folder(self):
        path = self.root / 'after/fixed-ai/01/result.json'
        path.write_bytes((self.root / 'before/fixed-ai/01/result.json').read_bytes())
        with self.assertRaisesRegex(ValueError, 'reused'):
            compare(self.root)
        self.assertFalse((self.root / 'review').exists())

    def test_third_reference_stays_blind_and_incomplete_ratings_cannot_score(self):
        refs = self.root / 'reference'
        for i in range(1, 11):
            path = refs / f'{i:02}'
            path.mkdir(parents=True)
            for j in range(1, 7):
                (path / f'slide-{j:03}.png').write_bytes(b'marker')
        with (self.root / 'scorecard.csv').open('w', newline='') as handle:
            writer = csv.writer(handle)
            writer.writerow(['Case', 'Design', 'Count'])
            for group in GROUPS:
                for i in range(1, 11):
                    writer.writerow([f'{i:02}', 'Let AI choose' if group.endswith('-ai') else 'Import template',
                                     '6' if group.startswith('fixed') else 'Auto'])
        compare(self.root, refs)
        ratings = self.root / 'review/ratings.csv'
        self.assertNotIn('astra', ratings.read_text().lower())
        self.assertEqual(len(list((self.root / 'review/fixed-ai/01').iterdir())), 3)
        with self.assertRaisesRegex(ValueError, 'pass or fail'):
            score_pairs(self.root)
        with ratings.open() as handle:
            scores = list(csv.DictReader(handle))
        self.assertEqual(len(scores), 90)
        for row in scores:
            for column in ['meaning', 'no clipping or overlap', 'supported exhibits', 'critical checks']:
                row[column] = 'pass'
            for column in ['verified anchors', 'clarity', 'design']:
                row[column] = '3'
            if row['group'] == 'auto-ai' and row['case'] == '01':
                row['verified anchors'] = '2'
        with ratings.open('w', newline='') as handle:
            writer = csv.DictWriter(handle, fieldnames=list(scores[0]))
            writer.writeheader()
            writer.writerows(reversed(scores))
        result = score_pairs(self.root)
        self.assertEqual(result['blockedPairs'], 1)
        self.assertEqual(result['candidateAnchors']['auto-ai'], 29)
        self.assertEqual(result['matchedBothCriteria'], 10)
        self.assertEqual(result['reference'], 'historical-astra')
        with (self.root / 'model-comparison.csv').open() as handle:
            self.assertEqual(len(list(csv.DictReader(handle))), 30)
        self.assertEqual(result['releaseReview'], 'pending')
        with (self.root / 'scored-pairs.csv').open() as handle:
            rows = list(csv.DictReader(handle))
        self.assertTrue(all('after-' in row['After revision/job'] for row in rows))
        self.assertEqual(len(rows), 40)

    def test_fresh_four_way_comparison_does_not_identify_provider_or_mix_in_history(self):
        direct = self.root / 'direct'
        stage = self.root / 'astra-appflowy'
        stage.mkdir()
        matrix = (self.root / 'matrix.json').read_bytes()
        (stage / 'builds.json').write_text(json.dumps({
            'kit': sha(matrix), 'builds': 'experiment', 'workspace': 'test',
        }))
        for task in json.loads(matrix)['tasks']:
            if task['group'] != 'fixed-ai':
                continue
            self.case('astra-appflowy', task['group'], task['key'], task['options'])
            folder = direct / task['key']
            folder.mkdir(parents=True)
            for n in range(1, 7):
                (folder / f'slide-{n:03}.png').write_bytes(b'marker')
        with self.assertRaisesRegex(ValueError, 'either'):
            compare(self.root, direct, direct_astra=direct)
        compare(self.root, direct_astra=direct, astra_appflowy=True)
        with (self.root / 'private-key.csv').open() as handle:
            rows = list(csv.DictReader(handle))
        self.assertEqual(len(rows), 100)
        self.assertEqual({r['release'] for r in rows}, {'before', 'after', 'direct-astra', 'astra-appflowy'})
        self.assertEqual(len(list((self.root / 'review/fixed-ai/01').iterdir())), 4)
        self.assertFalse(list((self.root / 'review/fixed-ai').rglob('thumbnail-*')))
        self.assertNotIn('astra', (self.root / 'review/ratings.csv').read_text().lower())

    def test_missing_preview_rejected(self):
        (self.root / 'after/auto-template/01/slide-002.png').unlink()
        with self.assertRaisesRegex(ValueError, 'Preview count'):
            compare(self.root)


if __name__ == '__main__':
    unittest.main()
