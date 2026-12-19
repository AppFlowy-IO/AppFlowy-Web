"""Independent export check. These tests need neither LibreOffice nor Poppler."""
import unittest

from inspect_exports import inspect_pages


def render(words):
    return '<doc xmlns="urn:fixture"><page width="960" height="540">' + ''.join(
        f'<word xMin="{x}" yMin="10" xMax="{x + 15}" yMax="20">{w}</word>' for w, x in words
    ) + '</page></doc>'


class ExportTest(unittest.TestCase):
    def setUp(self):
        self.slides = [{'elements': [
            {'kind': 'text', 'text': '24 accounts'},
            {'kind': 'table', 'columns': ['Weeks'], 'rows': [['18']]},
            {'kind': 'chart', 'unit': 'accounts', 'labels': True,
             'items': [{'label': 'Access', 'value': 15}]},
        ]}]
        self.words = [('24', 10), ('accounts', 40), ('Weeks', 100), ('18', 200),
                      ('accounts', 250), ('Access', 300), ('15', 350)]

    def test_counts_repeated_units_table_and_chart_values(self):
        self.assertEqual(list(inspect_pages(self.slides, render(self.words))), [(1, 7, 0, 0, 0)])
        partial = self.words[:3] + self.words[5:6]
        self.assertEqual(list(inspect_pages(self.slides, render(partial))), [(1, 4, 3, 0, 0)])

    def test_sign_and_decimal_place_are_part_of_the_number(self):
        for value in ['-12%', '−12%', '-1.2%']:
            slides = [{'elements': [{'kind': 'text', 'text': value}]}]
            lost = list(inspect_pages(slides, render([(value[1:], 10)])))
            self.assertEqual(lost[0][2], 1)
            same = list(inspect_pages(slides, render([(value.replace('−', '-'), 10)])))
            self.assertEqual(same[0][2], 0)

    def test_quarter_and_value_are_not_interchangeable(self):
        slides = [{'elements': [{'kind': 'text', 'text': 'Q1 2'}]}]
        lost = list(inspect_pages(slides, render([('Q2', 10), ('1', 50)])))
        self.assertEqual(lost[0][2], 2)

    def test_detects_off_slide_and_overlapping_words(self):
        result = list(inspect_pages(self.slides, render(self.words + [('x', 348), ('y', 953)])))
        self.assertEqual(result[0][-2:], (1, 1))

    def test_rejects_missing_pages_and_unusable_text_layers(self):
        with self.assertRaises(ValueError):
            list(inspect_pages(self.slides * 2, render(self.words)))
        with self.assertRaises(ValueError):
            list(inspect_pages(self.slides, render([])))
