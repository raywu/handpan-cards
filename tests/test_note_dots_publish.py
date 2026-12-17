"""Run the real publisher against the approved Note Dots route inventory."""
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
            if mode == 'waitlist':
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
            routes = tuple(p for p in PAGES if mode == 'waitlist' or '/waitlist/' not in p)
            assets = STATIC_ASSETS + (WAITLIST_ASSETS if mode == 'waitlist' else ())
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

    def test_waitlist_form_destinations_match_the_clean_local_route(self):
        for relative in (p for p in PAGES if "/waitlist/" in p):
            with self.subTest(route=relative):
                html = (Path(ROOT) / relative).read_text(encoding="utf-8")
                route = "/" + relative.removesuffix("index.html")
                forms = re.findall(r'<form\s[^>]*>', html)
                self.assertEqual(len(forms), 2)
                for form in forms:
                    self.assertEqual(re.findall(r'\baction="([^"]*)"', form), [route])
