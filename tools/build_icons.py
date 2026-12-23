"""Draw one 24x24 SVG icon per RL component, in the original canvas's style:
a rounded square in the palette group's colour with a dark line glyph.

    python3 tools/build_icons.py
"""
from __future__ import annotations

import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import rl_catalog as rc  # noqa: E402
try:
    import general_boxes as gbx  # noqa: E402
except ImportError:  # the RL Builder has no general building blocks
    gbx = None
from build_catalog import GENERAL_COLORS  # noqa: E402

GENERAL_GLYPH = {"g_frozen_base": "lock", "g_prefix_vectors": "layers", "g_teacher": "lock", "g_student": "brain", "g_distill_loss": "scale",
                 "g_draft": "sparkle", "g_target": "lock", "g_accept": "check", "g_fp_weights": "layers", "g_fake_quant": "ruler"}

ICONS = os.path.join(os.path.dirname(HERE), "icons")
K = "#0a1020"
SW = 1.7


def s(d, w=SW, fill="none"):
    return f'<path d="{d}" fill="{fill}" stroke="{K}" stroke-width="{w}" stroke-linejoin="round" stroke-linecap="round"/>'


def circle(cx, cy, r, fill="none"):
    return f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{fill}" stroke="{K}" stroke-width="{SW}"/>'


GLYPHS = {
    "db": s("M5.5 6.5 V17.5 C5.5 19 8.4 20.1 12 20.1 C15.6 20.1 18.5 19 18.5 17.5 V6.5") + '<ellipse cx="12" cy="6.5" rx="6.5" ry="2.6" fill="none" stroke="#0a1020" stroke-width="1.7"/>' + s("M5.5 12 C5.5 13.5 8.4 14.6 12 14.6 C15.6 14.6 18.5 13.5 18.5 12", 1.4),
    "scale": s("M12 4 V19 M7 19 H17 M4 8 H20") + s("M4 8 L2.5 13 H7.5 Z M20 8 L18.5 13 H23.5 Z", 1.4),
    "thumb": s("M7 11 V19 H4.5 V11 Z M7 11 L11 4.5 C12.5 4.5 13 5.5 12.6 7.2 L12 10 H18 C19.3 10 20 11 19.7 12.2 L18.3 17.8 C18 18.8 17.3 19 16.5 19 H7"),
    "brackets": s("M8 5 L4 12 L8 19 M16 5 L20 12 L16 19 M13.5 5 L10.5 19"),
    "shield": s("M12 3 L19 5.8 V11 C19 15.6 16 19 12 21 C8 19 5 15.6 5 11 V5.8 Z") + s("M8.8 11.6 L11.2 14 L15.4 9"),
    "funnel": s("M4 5 H20 L14 12.5 V19 L10 17 V12.5 Z"),
    "sparkle": s("M12 3 L13.8 10.2 L21 12 L13.8 13.8 L12 21 L10.2 13.8 L3 12 L10.2 10.2 Z"),
    "people": circle(8.5, 8, 2.8) + circle(15.5, 8, 2.8) + s("M3.5 19 C3.5 15 6 13 8.5 13 C11 13 13.5 15 13.5 19 M10.5 19 C10.5 15 13 13 15.5 13 C18 13 20.5 15 20.5 19"),
    "judge": s("M5 20 H15 M10 20 V16 M6 16 H14") + s("M13 3.5 L20.5 11 M11 5.5 L18.5 13 M12 4.5 L19.5 12 L16 15.5 L8.5 8 Z"),
    "brain": s("M9 4.5 C6.5 4.5 5 6.5 5.5 8.5 C3.8 9.5 3.8 12.5 5.5 13.5 C5 16 6.8 18.5 9.5 18 L12 19.5 L14.5 18 C17.2 18.5 19 16 18.5 13.5 C20.2 12.5 20.2 9.5 18.5 8.5 C19 6.5 17.5 4.5 15 4.5 C14 3.5 13 3.5 12 4.5 C11 3.5 10 3.5 9 4.5 Z") + s("M12 4.5 V19.5", 1.3),
    "lock": s("M6 11 H18 V20 H6 Z M8.5 11 V8 C8.5 5.8 10 4.2 12 4.2 C14 4.2 15.5 5.8 15.5 8 V11") + circle(12, 15.5, 1.3, K),
    "layers": s("M12 4 L20 8 L12 12 L4 8 Z M4 12 L12 16 L20 12 M4 16 L12 20 L20 16"),
    "merge": s("M6 4 V9 C6 12 12 12 12 15 V20 M18 4 V9 C18 12 12 12 12 15 M9 17 L12 20 L15 17"),
    "check": circle(12, 12, 8) + s("M8 12.3 L11 15.2 L16.4 9.2"),
    "code": s("M8 7 L3.5 12 L8 17 M16 7 L20.5 12 L16 17") + s("M11 16 L13 16", 2.2),
    "ruler": s("M3 15 L15 3 L21 9 L9 21 Z M7 13 L9 15 M10 10 L12 12 M13 7 L15 9", 1.5),
    "star": s("M12 3.5 L14.6 9 L20.5 9.6 L16 13.6 L17.4 19.5 L12 16.4 L6.6 19.5 L8 13.6 L3.5 9.6 L9.4 9 Z"),
    "steps": s("M4 19 H9 V14 H14 V9 H19 V4") + circle(9, 14, 1.2, K) + circle(14, 9, 1.2, K) + circle(19, 4, 1.2, K),
    "plus": circle(12, 12, 8) + s("M12 7.5 V16.5 M7.5 12 H16.5"),
    "scroll": s("M7 4 H17 C18.5 4 19 5 19 6 V18 C19 19.5 18 20 17 20 H7 C5.5 20 5 19 5 18 V6 C5 5 5.5 4 7 4 Z M8.5 9 H15.5 M8.5 12 H15.5 M8.5 15 H13"),
    "dice": s("M5 5 H19 V19 H5 Z") + circle(9, 9, 1.1, K) + circle(15, 15, 1.1, K) + circle(12, 12, 1.1, K) + circle(15, 9, 1.1, K) + circle(9, 15, 1.1, K),
    "trophy": s("M8 4 H16 V9 C16 11.5 14.2 13.5 12 13.5 C9.8 13.5 8 11.5 8 9 Z M8 6 H4.5 C4.5 9 6 10.5 8.3 10.5 M16 6 H19.5 C19.5 9 18 10.5 15.7 10.5 M12 13.5 V17 M8.5 20 H15.5 L14.5 17 H9.5 Z"),
    "globe": circle(12, 12, 8) + s("M4 12 H20 M12 4 C9.5 7 9.5 17 12 20 M12 4 C14.5 7 14.5 17 12 20", 1.4),
    "loop": s("M18.5 9 A7 7 0 1 0 19 13.5") + s("M19.5 4.5 V9.5 H14.5"),
    "anchor": circle(12, 5.5, 2) + s("M12 7.5 V20 M8 11 H16 M4.5 13.5 C5 17.5 8 20 12 20 C16 20 19 17.5 19.5 13.5"),
    "chart": s("M4 20 H20 M4 20 V4") + s("M7 16 L11 11 L14 13.5 L19 7"),
    "alarm": s("M12 4 C8.5 4 6.5 6.8 6.5 10 V14.5 L4.5 17.5 H19.5 L17.5 14.5 V10 C17.5 6.8 15.5 4 12 4 Z M10 20 C10.5 21 13.5 21 14 20"),
    "flask": s("M9.5 3.5 H14.5 M10.5 3.5 V9 L5 18.5 C4.5 19.5 5 20.5 6.2 20.5 H17.8 C19 20.5 19.5 19.5 19 18.5 L13.5 9 V3.5 M7.3 15 H16.7"),
    "box": s("M12 3.5 L20 7.5 V16.5 L12 20.5 L4 16.5 V7.5 Z M4 7.5 L12 11.5 L20 7.5 M12 11.5 V20.5"),
    "chip": s("M7 7 H17 V17 H7 Z M10 10 H14 V14 H10 Z M9 7 V4 M12 7 V4 M15 7 V4 M9 17 V20 M12 17 V20 M15 17 V20 M7 9 H4 M7 12 H4 M7 15 H4 M17 9 H20 M17 12 H20 M17 15 H20", 1.4),
    "rocket": s("M12 3 C15.5 5 17 9 16 14 L12 17 L8 14 C7 9 8.5 5 12 3 Z M8 14 L5 16.5 L6 19.5 L9 17.5 M16 14 L19 16.5 L18 19.5 L15 17.5 M10.5 19 L12 21.5 L13.5 19") + circle(12, 9, 1.6),
    "gear": circle(12, 12, 6.2) + circle(12, 12, 2.2, K),
}


def main():
    colors = {n: c for (n, c, _b) in rc.RL_GROUPS}
    os.makedirs(ICONS, exist_ok=True)
    for c in rc.COMPONENTS:
        g = GLYPHS.get(c.get("glyph", "gear"))
        if g is None:
            raise SystemExit(f"no glyph {c['glyph']} for {c['id']}")
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">'
               f'<rect x="0" y="0" width="24" height="24" rx="6" fill="{colors[c["category"]]}"/>{g}</svg>')
        with open(os.path.join(ICONS, c["id"] + ".svg"), "w") as f:
            f.write(svg)
    for (gid, _name, catg, _desc, _role) in (gbx.INTERNAL if gbx else []):
        svg = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24">'
               f'<rect x="0" y="0" width="24" height="24" rx="6" fill="{GENERAL_COLORS[catg]}"/>{GLYPHS[GENERAL_GLYPH[gid]]}</svg>')
        with open(os.path.join(ICONS, gid + ".svg"), "w") as f:
            f.write(svg)
    print(f"wrote {len(rc.COMPONENTS) + (len(gbx.INTERNAL) if gbx else 0)} icons")


if __name__ == "__main__":
    main()
