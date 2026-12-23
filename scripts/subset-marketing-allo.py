# Rebuilds the marketing site's Allo subsets from apps/web's allo-font package after `pnpm install`.
# Each Allo face in fonts.css names its output file and unicode-range. Run with fonttools 4.69.1:
# uv run --python 3.12 --with fonttools==4.69.1 --with brotli==1.2.1 scripts/subset-marketing-allo.py
import io
import re
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "apps/web/node_modules/allo-font/fonts/webfonts/AlloVariableFriendly.woff2"
FONTS = ROOT / "apps/marketing/src/assets/fonts"
FACE = re.compile(
    r'font-family: "Allo";.*?url\(\.\./assets/fonts/(allo-[\w-]+\.woff2)[^)]*\).*?unicode-range:([^;]+);',
    re.S,
)

instance = io.BytesIO()
source = TTFont(SOURCE, recalcTimestamp=False)
instancer.instantiateVariableFont(source, {"wght": (400, 700)}).save(instance)

css = (ROOT / "apps/marketing/src/styles/fonts.css").read_text()
for name, ranges in FACE.findall(css):
    instance.seek(0)
    font = TTFont(instance, recalcTimestamp=False)
    options = subset.Options(layout_features=["*"], flavor="woff2")
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=subset.parse_unicodes(",".join(ranges.split())))
    subsetter.subset(font)
    font.flavor = "woff2"
    font.save(FONTS / name)
    print(name, (FONTS / name).stat().st_size)
