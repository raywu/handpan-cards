"""Run the real publisher against the approved Note Dots route inventory."""
import hashlib
from html import unescape
import json
import os
import re
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from tests import test_site_files
from tests.test_site_files import ROOT, fake_site
from tests.test_site_files import CUSTOM_SCALE_DIRS, CUSTOM_SCALE_PAGES

PAGES = tuple((Path(ROOT) / 'tests/fixtures/note_dots_routes.txt').read_text().splitlines())
STATIC_ASSETS = (
    'dots/style.css', 'dots/language.js', 'dots/assets/compact-24.svg', 'dots/assets/large-72.svg',
    'dots/assets/compact-24.webp', 'dots/assets/large-72.webp',
    'dots/assets/compact-24.pdf', 'dots/assets/large-72.pdf',
    'dots/assets/note-dot.svg', 'dots/assets/note-dot.png', 'dots/assets/octave-card.png',
)
WAITLIST_ASSETS = ('dots/waitlist.js', 'dots/waitlist.css', 'dots/waitlist-analytics.js')
INDEXABLE = '<!doctype html><html><head></head><body></body></html>'
NOINDEX = INDEXABLE.replace('</head>', '<meta name="robots" content="noindex"></head>')


class NoteDotsPublishTest(unittest.TestCase):
    def check_publish(self, branch, guides, mode, defect=None):
        with tempfile.TemporaryDirectory() as workspace:
            source = Path(workspace) / 'source'
            output = Path(workspace) / 'output'
            optional = test_site_files.OptionalPublishTest().custom_guide_source_tree()
            if guides:
                optional += [d + '/' for d in CUSTOM_SCALE_DIRS] + sorted(CUSTOM_SCALE_PAGES)
            fake_site(source, optional)
            helper = Path(ROOT) / 'tools/check_note_dots_publish.py'
            if helper.is_file():
                shutil.copy(helper, source / 'tools')
            if mode in ('waitlist', 'country', 'country-rollback'):
                (source / 'tools/build_note_dots_routes.py').write_text(
                    "import sys\n"
                    "assert sys.argv[1:] == ['--with-account', '--check']\n"
                    + ("sys.exit('Note Dots candidate Account output drift')\n"
                       if defect == 'stale-runtime' else ""),
                    encoding='utf-8',
                )
            if branch == 'dev':
                (source / 'qa-seed.html').write_text('qa')
                qa = Path(ROOT) / 'tools/qa'
                if (qa / 'build_custom_preview.py').is_file():
                    shutil.copytree(qa, source / 'tools/qa')
                    shutil.copy(Path(ROOT) / 'index.html', source / 'index.html')
            routes = tuple(p for p in PAGES if mode != 'static' or '/waitlist/' not in p)
            assets = STATIC_ASSETS + (WAITLIST_ASSETS if mode != 'static' else ())
            for relative in routes + assets:
                target = source / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                content = INDEXABLE if '/waitlist/' in relative else NOINDEX
                if mode == 'waitlist' and re.search(r'/dots/(?:compact-24|large-72)/', '/' + relative):
                    content = (Path(ROOT) / relative).read_text()
                if target.suffix == '.pdf':
                    pdf = (Path(ROOT) / relative).read_bytes()
                    self.assertTrue(pdf.startswith(b'%PDF-'), relative)
                    target.write_bytes(pdf)
                else:
                    target.write_text(content if relative in routes else relative)
            if mode.startswith('country'):
                payload = b'// synthetic immutable controller fixture\n'
                fingerprint = hashlib.sha256(payload).hexdigest()
                controller = f'dots/waitlist-country-{fingerprint}.js'
                manifest = 'dots/waitlist-country-assets.json'
                (source / controller).write_bytes(payload)
                (source / manifest).write_text(json.dumps([controller]))
                assets += (controller, manifest)
                for page in routes:
                    if '/waitlist/' not in page:
                        continue
                    path = source / page
                    file = controller if mode == 'country' else 'dots/waitlist.js'
                    path.write_text(INDEXABLE.replace('</head>', f'<script defer src="/{file}"></script></head>'))
                if defect == 'missing-country-asset':
                    (source / controller).unlink()
                if defect == 'changed-country-asset':
                    (source / controller).write_text('bad bytes')
                if defect == 'extra-country-asset':
                    (source / 'dots' / ('waitlist-country-' + '0' * 64 + '.js')).write_text('unapproved')
            if defect == 'missing-localized':
                (source / 'fr/dots/waitlist/index.html').unlink()
                (source / 'dots/index.html').write_text(NOINDEX.replace('</body>', '<a href="/fr/dots/waitlist">Join</a></body>'))
            if defect == 'waitlist-noindex':
                (source / 'de/dots/waitlist/index.html').write_text(NOINDEX)
            if defect == 'missing-support':
                (source / 'dots/waitlist.js').unlink()
            if defect == 'missing-analytics':
                (source / 'dots/waitlist-analytics.js').unlink()
            if defect == 'missing-dot-image':
                (source / 'dots/assets/note-dot.png').unlink()
            if defect in ('compact-24.pdf', 'large-72.pdf'):
                (source / 'dots/assets' / defect).unlink()
            if defect == 'comment-noindex':
                (source / 'de/dots/index.html').write_text(NOINDEX.replace('<meta name="robots" content="noindex">', '<!-- <meta name="robots" content="noindex"> -->'))
            if defect == 'inert-noindex':
                (source / 'de/dots/index.html').write_text(NOINDEX.replace('<meta name="robots" content="noindex">', '<template><meta name="robots" content="noindex"></template>'))
            if defect == 'unknown-locale':
                p = source / 'nl/dots/index.html'
                p.parent.mkdir(parents=True)
                p.write_text(NOINDEX)
            if defect == 'mock-source':
                (source / 'dots/waitlist-mock.js').write_text('synthetic')
            if defect == 'advertised-extensionless':
                (source / 'index.html').write_text('<a href="/dots/waitlist">Join</a>')
            if defect == 'symlink':
                p = source / 'dots/assets/compact-24.svg'
                p.unlink()
                p.symlink_to(source / 'index.html')

            result = subprocess.run(
                ['sh', source / 'tools/publish.sh', output],
                capture_output=True, text=True, env={**os.environ, 'CF_PAGES_BRANCH': branch},
            )
            if defect:
                self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
                self.assertFalse(output.exists(), result.stdout + result.stderr)
                self.assertIn('Note Dots', result.stderr)
                return

            self.assertEqual(result.returncode, 0, result.stderr)
            actual = {str(p.relative_to(output)) for p in output.rglob('*')
                      if p.is_file() and 'dots' in p.relative_to(output).parts}
            self.assertEqual(actual, set(routes + assets))
            for relative in routes + assets:
                self.assertEqual((output / relative).read_bytes(), (source / relative).read_bytes())
            if mode == 'waitlist':
                for relative in routes:
                    detail = re.fullmatch(r'(.*?/)?dots/(compact-24|large-72)/index.html', relative)
                    if not detail:
                        continue
                    locale, size = detail.groups()
                    html = (output / relative).read_text()
                    join = f'href="/{locale or ""}dots/waitlist/?size={size}"'
                    artwork = f'<img src="/dots/assets/{size}.svg"'
                    download = f'href="/dots/assets/{size}.pdf" download="note-dots-{size}.pdf"'
                    with self.subTest(detail=relative):
                        self.assertTrue(html.find(join) < html.find(artwork) < html.find(download)
                                        and html.find(join) >= 0,
                                        'Show waitlist, artwork, then print actions in that order')
                        self.assertIn(f'<a href="/dots/assets/{size}.pdf">', html)
            for filename in ('compact-24.svg', 'large-72.svg', 'compact-24.pdf', 'large-72.pdf'):
                self.assertRegex((output / '_headers').read_text(),
                                 rf'(?m)^/dots/assets/{filename}\n  X-Robots-Tag: noindex$')

    def test_complete_localized_and_legacy_dots_publish_in_main_and_dev(self):
        for branch in ('main', 'dev'):
            for guides in (False, True):
                for mode in ('static', 'waitlist'):
                    with self.subTest(branch=branch, guides=guides, mode=mode):
                        self.check_publish(branch, guides, mode)

    def test_incomplete_or_unapproved_dots_refused_before_output(self):
        for branch in ('main', 'dev'):
            for guides in (False, True):
                for defect in ('missing-localized', 'waitlist-noindex', 'missing-support', 'comment-noindex',
                               'inert-noindex', 'unknown-locale', 'mock-source', 'symlink', 'stale-runtime', 'missing-analytics',
                               'missing-dot-image', 'compact-24.pdf', 'large-72.pdf'):
                    with self.subTest(branch=branch, guides=guides, defect=defect):
                        self.check_publish(branch, guides, 'waitlist', defect)
                with self.subTest(branch=branch, guides=guides, defect='advertised-extensionless'):
                    self.check_publish(branch, guides, 'static', 'advertised-extensionless')


    def test_country_asset_inventory_in_forward_and_v5_rollback_publish(self):
        for mode in ('country', 'country-rollback'):
            for defect in (None, 'missing-country-asset', 'changed-country-asset', 'extra-country-asset', 'missing-support'):
                with self.subTest(mode=mode, defect=defect):
                    self.check_publish('main', False, mode, defect)

    def test_all_country_options_match_the_pinned_codes_in_every_route(self):
        source = Path(ROOT) / 'src/note-dots/countries.json'
        labels = json.loads(source.read_text(encoding='utf-8'))
        codes = sorted(labels['en'])
        self.assertEqual(len(codes), 249)
        german_order = list(labels['de'])
        french_order = list(labels['fr'])
        self.assertLess(german_order.index('AT'), german_order.index('PL'))
        self.assertLess(french_order.index('EG'), french_order.index('FI'))
        self.assertEqual(hashlib.sha256((' '.join(codes) + '\n').encode()).hexdigest(),
                         'b2b6fd87b51e5cc106f1de72b3fb326dec3f45b2e19fb3d5cb12ce094c199163')
        manifest = json.loads((Path(ROOT) / 'dots/waitlist-country-assets.json').read_text())
        for path in (p for p in PAGES if '/waitlist/' in p):
            with self.subTest(path=path):
                html = (Path(ROOT) / path).read_text(encoding='utf-8')
                picker = re.search(r'<select id="waitlist-country"[^>]*>(.*?)</select>', html, re.S)
                self.assertIsNotNone(picker)
                self.assertEqual(re.findall(r'<option value="([^"]*)">', picker[1]).count(''), 1)
                prefix = path.split('/')[0]
                locale = {'zh-hans': 'zh-Hans', 'zh-hant': 'zh-Hant', 'dots': 'en'}.get(prefix, prefix)
                featured = set('AU CA CN DE ES FR GB HK IN IT JP NL SG TW US VN'.split())
                groups = re.findall(r'<optgroup label="([^"]+)">(.*?)</optgroup>', picker[1], re.S)
                messages = json.loads((Path(ROOT) / 'data/i18n' / f'{locale}.json').read_text(encoding='utf-8'))
                self.assertEqual([unescape(label) for label, _ in groups],
                                 [messages.get('note_dots.country_featured'), messages.get('note_dots.country_more')])
                self.assertEqual(len(groups), 2)
                self.assertRegex(picker[1], r'^\s*<option value="">[^<]+</option>\s*<optgroup')
                self.assertNotRegex(picker[1], r'<option[^>]*\sselected(?:\s|=|>)')
                self.assertEqual(re.findall(r'<option value="([A-Z]{2})">', groups[0][1]),
                                 [code for code in labels[locale] if code in featured])
                self.assertEqual(re.findall(r'<option value="([A-Z]{2})">', groups[1][1]),
                                 [code for code in labels[locale] if code not in featured])
                self.assertEqual(sorted(re.findall(r'<option value="([A-Z]{2})">', picker[1])), codes)
                self.assertEqual(sorted(labels[locale]), codes)
                controller = re.search(r'<script defer src="/(dots/waitlist-country-[a-f0-9]{64}\.js)">', html)
                self.assertIsNotNone(controller)
                self.assertIn(controller[1], manifest)

    def test_waitlist_form_destinations_match_the_clean_local_route(self):
        for relative in (p for p in PAGES if "/waitlist/" in p):
            with self.subTest(route=relative):
                html = (Path(ROOT) / relative).read_text(encoding="utf-8")
                route = "/" + relative.removesuffix("index.html")
                forms = re.findall(r'<form\s[^>]*>', html)
                self.assertEqual(len(forms), 2)
                for form in forms:
                    self.assertEqual(re.findall(r'\baction="([^"]*)"', form), [route])
