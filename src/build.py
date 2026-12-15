"""Inline core.js and ui.js into template.html and write ../index.html."""
import pathlib
here = pathlib.Path(__file__).parent
t = (here / 'template.html').read_text()
t = t.replace('/*CORE*/', (here / 'core.js').read_text()).replace('/*UI*/', (here / 'ui.js').read_text())
(here.parent / 'index.html').write_text(t)
