# Makes the site's small local image copies (run after changing a footer tile or a code-only Work cover):
#  img/soft/*.png  the blurred backdrops (Work + footers), already blurred and saturated, so the page needs no CSS blur
#                  (a live full-screen blur froze iPhone Safari for 1-2s on every section change)
#  img/m/*.jpg     phone-sized copies (1200px; portrait 1100px): sharp on a 3x iPhone, half the download
# python3 soft-local.py   (needs Pillow)
from PIL import Image, ImageFilter, ImageEnhance
import os
os.makedirs("img/soft", exist_ok=True); os.makedirs("img/m", exist_ok=True)
def soft(src, out, sat):
    im = Image.open(src).convert("RGB")
    w, h = im.size; sw = 16; sh = max(1, round(sw * h / w))
    small = ImageEnhance.Color(im.resize((sw, sh), Image.BOX)).enhance(sat)
    W = 256; H = max(1, round(W * h / w))
    big = small.resize((W, H), Image.BICUBIC).filter(ImageFilter.GaussianBlur(W * 0.04))
    big.save(out, optimize=True)
for i in range(10): soft(f"img/tile/{i:02d}.jpg", f"img/soft/foot-{i:02d}.png", 1.9)
for n in ["cursair", "match-the-mood"]: soft(f"img/{n}.jpg", f"img/soft/{n}.png", 1.3)
def phone(src, out, w):
    im = Image.open(src).convert("RGB"); W, H = im.size
    im.resize((w, round(w * H / W)), Image.LANCZOS).save(out, quality=84, optimize=True, progressive=True)
phone("img/cursair.jpg", "img/m/cursair.jpg", 1200)
phone("img/match-the-mood.jpg", "img/m/match-the-mood.jpg", 1200)
phone("img/portrait.jpg", "img/m/portrait.jpg", 1100)
