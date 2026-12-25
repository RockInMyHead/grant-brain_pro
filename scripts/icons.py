"""Rebuild the local Material Symbols subset with fonttools and brotli."""
from fontTools.ttLib import TTFont
from fontTools import subset
from pathlib import Path
import json

icons = """
bookmark e866
auto_awesome e65f
keyboard_arrow_down e5cf
keyboard_arrow_up e5ce
notifications e7f4
menu e5d2
close e5cd
event_available e614
assignment e85d
description e873
videocam e04b
edit_calendar e742
location_on e0c8
arrow_forward e5c8
arrow_back e5c4
calendar_month ebcc
schedule e8b5
check e5ca
tune e429
search e8b6
search_off ea76
bookmark_border e867
verified ef76
star e838
info e88e
sort e164
"""
lookup = {name: chr(int(cp,16)) for name, cp in (row.split() for row in icons.strip().splitlines())}
font = TTFont("node_modules/material-symbols/material-symbols-rounded.woff2")
mapping=font.getBestCmap()
for name, code in lookup.items():
    print(name, mapping[ord(code)])
options = subset.Options()
options.layout_features = []
subsetter = subset.Subsetter(options)
subsetter.populate(text="".join(lookup.values()))
subsetter.subset(font)
font.save('src/assets/symbols.woff2')
Path('src/glyphs.ts').write_text('export const glyphs = '+json.dumps(lookup,indent=2)+' as const\n')
