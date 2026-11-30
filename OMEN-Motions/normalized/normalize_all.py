#!/usr/bin/env python3
"""OMEN 모션 GIF 전체를 JIN 기준표 규격으로 정규화한다.

동작마다 '기준 프레임'을 정하고, 그 프레임의 실루엣을 JIN 기준표의 같은 프레임 박스에 맞춘다.
- 배율: 기준 프레임 높이 → JIN 기준 프레임 높이 (모든 프레임에 같은 배율)
- 가로: 기준 프레임 실루엣 중심 → JIN 박스 중심
- 세로: (y_ref 프레임) 실루엣 바닥 → JIN 박스 바닥 (지면 동작은 지면선과 같음)
출력: OMEN-<name>.png(가로 스트립, 투명), preview/OMEN-<name>-2x.gif, report.json
"""
import json
import os
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

SRC = os.environ.get("OMEN_SRC", "/mnt/user-data/uploads/OMEN-Motions")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/home/claude/normalized"
BG = (0x23, 0x26, 0x2E)

# name, src, canvas, ref frame, JIN target box (x,y,w,h), extra
MOTIONS = [
    ("idle", "stand", (120, 168), 1, (7, 7, 105, 157), {}),
    ("walk-forward", "walk-forward", (120, 168), 1, (2, 11, 116, 153), {}),
    ("walk-backward", "walk-backward", (120, 168), 1, (1, 10, 101, 154), {}),
    ("crouch-walk-forward", "sit-walk-forward", (120, 168), 1, (1, 66, 106, 98), {}),
    ("crouch-walk-backward", "sit-walk-backward", (120, 168), 1, (20, 66, 78, 98), {}),
    ("dash-forward", "dash-forward", (208, 192), 1, (51, 31, 105, 157), {}),
    ("dash-backward", "dash-backward", (208, 192), 1, (51, 31, 105, 157), {}),
    ("guard-up", "guard-up", (120, 168), 1, (7, 7, 105, 157), {}),
    ("guard-down", "guard-up", (120, 168), 1, (7, 7, 105, 157), {"order": [4, 3, 2, 1]}),
    ("crouch", "sit", (120, 168), 1, (7, 7, 105, 157), {}),
    ("stand-up", "sit", (120, 168), 1, (7, 7, 105, 157), {"order": [4, 3, 2, 1]}),
    ("jump", "jump", (120, 256), 1, (7, 95, 105, 157), {"order": [1,2,3,4,5,6,7,8,9,10,1], "lift": [0,0,12,50,88,108,100,60,22,0,0], "ground": 252}),
    ("single-1", "atk_01", (208, 168), 1, (27, 7, 105, 157), {"tip": (3, 152, (42, 47))}),
    ("single-2", "atk_02", (208, 168), 1, (27, 7, 105, 157), {"tip": (3, 151, (50, 55))}),
    ("single-3", "atk_03", (208, 168), 1, (27, 7, 105, 157), {"tip": (3, 167, (48, 53)), "keep": 0.15, "order": [1, 4, 3, 4, 1]}),
    ("crouch-jab", "atk-sit", (208, 168), 1, (27, 66, 105, 98), {"tip": (3, 144, (97, 101))}),
    ("calf-kick", "calf-kick", (208, 168), 1, (27, 7, 105, 157), {"tip": (4, 171, (151, 156)), "tol": 48}),
    ("air-kick", "air-kick", (208, 256), 1, (49, 35, 73, 111), {"tip": (3, 180, (82, 90))}),
    ("grab-attempt", "grab", (208, 168), 1, (27, 7, 105, 157), {"tip": (3, 191, (45, 46))}),
    ("grab-whiff", "grab", (208, 168), 1, (27, 7, 105, 157), {"order": [3, 2, 1, 1]}),
    ("grab-success-thrower", "throw", (480, 224), 8, (179, 59, 105, 157), {}),
    ("thrown", "thrown", (480, 224), 1, (317, 62, 103, 154), {"x_track": [329.5, 324.5, 317.0, 256.5, 182.5, 158.5, 147.5, 146.0]}),
    ("standing-hit", "high-hit-reaction", (208, 168), 4, (27, 7, 105, 157), {}),
    ("low-hit", "low-hit-reaction", (208, 168), 4, (27, 7, 105, 157), {}),
    ("crouch-hit", "sit-hit-reaction", (208, 168), 4, (27, 66, 105, 98), {}),
    ("air-knockdown", "air-knockdown", (384, 256), 1, (269, 33, 69, 111), {"y_ref": (9, 252), "y_track": [144, 142, 139, 153, 178, 211, 252, 249, 252], "x_track": [303.5, 288.0, 266.0, 252.5, 222.5, 192.5, 158.0, 147.0, 152.0]}),
    ("knockdown-get-up", "get-up", (384, 256), 6, (114, 95, 105, 157), {}),
]


def load(path):
    im = Image.open(path)
    fr, du = [], []
    for i in range(im.n_frames):
        im.seek(i)
        fr.append(np.array(im.convert("RGB")))
        du.append(im.info.get("duration", 100))
    return fr, du


def masks_for(frames, tol, keep=0.02):
    raw = []
    for rgb in frames:
        border = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]])
        bg = np.median(border, axis=0)
        raw.append(np.abs(rgb.astype(int) - bg).sum(2) > tol)
    # 모든 프레임에 공통으로 깔린 가로 바닥선(행 전체를 덮는 줄) 찾기
    cov = np.median(np.stack([m.mean(1) for m in raw]), axis=0)
    line_rows = np.where(cov >= 0.8)[0]
    out = []
    for m in raw:
        m = m.copy()
        if len(line_rows):
            r0, r1 = max(line_rows.min() - 2, 0), min(line_rows.max() + 2, m.shape[0] - 1)
            above = m[max(r0 - 6, 0):r0].any(0)
            above = ndimage.binary_dilation(above, iterations=2)
            for r in range(r0, r1 + 1):
                m[r] &= above  # 캐릭터 바로 아래(발바닥·누운 몸)만 남김
        lab, n = ndimage.label(m)
        if n > 1:
            sizes = ndimage.sum(m, lab, range(1, n + 1))
            kept = [i + 1 for i, s in enumerate(sizes) if s >= sizes.max() * keep]
            m = np.isin(lab, kept)
        out.append(m)
    return out, len(line_rows)


def bbox(m):
    ys, xs = np.where(m)
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def shrink(rgb, m, scale):
    h, w = m.shape
    pm = np.dstack([rgb, m * 255]).astype(np.float32)
    pm[..., :3] *= pm[..., 3:4] / 255
    nw, nh = round(w * scale), round(h * scale)
    ch = [np.array(Image.fromarray(pm[..., c], "F").resize((nw, nh), Image.LANCZOS)) for c in range(4)]
    s = np.dstack(ch)
    a = s[..., 3]
    col = np.where(a[..., None] > 1, s[..., :3] * 255 / np.maximum(a[..., None], 1), 0)
    return np.dstack([np.clip(col, 0, 255), np.where(a >= 128, 255, 0)]).astype(np.uint8)


def run():
    os.makedirs(f"{OUT}/preview", exist_ok=True)
    report = {}
    cache = {}
    for name, src, (cw, chh), ref, (tx, ty, tw, th), ex in MOTIONS:
        path = f"{SRC}/{src}.gif"
        if not os.path.exists(path):
            report[name] = {"skipped": "source missing"}
            continue
        if src not in cache:
            fr, du = load(path)
            ms, nline = masks_for(fr, ex.get("tol", 30), ex.get("keep", 0.02))
            cache[src] = (fr, du, ms, nline)
        fr, du, ms, nline = cache[src]
        rx0, ry0, rx1, ry1 = bbox(ms[ref - 1])
        scale = th / (ry1 - ry0 + 1)
        cx_src = (rx0 + rx1 + 1) / 2
        cx_dst = tx + tw / 2
        if "y_ref" in ex:
            yf, ybot = ex["y_ref"]
            bot_src = bbox(ms[yf - 1])[3] + 1
        else:
            bot_src, ybot = ry1 + 1, ty + th
        ox = round(cx_dst - cx_src * scale)
        oy = round(ybot - bot_src * scale)

        order = ex.get("order", list(range(1, len(fr) + 1)))
        sprites, pos = [], []
        for i, k in enumerate(order):
            sp = shrink(fr[k - 1], ms[k - 1], scale)
            px, py = ox, oy
            a = sp[..., 3] > 0
            sx0, sy0, sx1, sy1 = bbox(a)
            if "x_track" in ex:  # JIN 시트의 프레임별 가로 중심을 따라감
                px = round(ex["x_track"][i] - (sx0 + sx1 + 1) / 2)
            if "y_track" in ex:  # JIN 시트의 프레임별 실루엣 바닥 y를 따라감
                py = ex["y_track"][i] - (sy1 + 1)
            if "lift" in ex:  # 발바닥 이격량을 기준표 값으로 고정
                py = ex["ground"] - ex["lift"][i] - (sy1 + 1)
            sprites.append((sp, sx0, sy0, sx1, sy1))
            pos.append([px, py])
        # 모든 프레임을 같은 양만큼만 옮겨 캔버스 안에 1px 여백을 둔다
        lo = min(p[0] + s[1] for p, s in zip(pos, sprites))
        hi = max(p[0] + s[3] for p, s in zip(pos, sprites))
        shift = 1 - lo if lo < 1 else (cw - 2 - hi if hi > cw - 2 else 0)
        frames, boxes = [], []
        for (sp, *_), (px, py) in zip(sprites, pos):
            px += shift
            cv = Image.new("RGBA", (cw, chh), (0, 0, 0, 0))
            cv.alpha_composite(Image.fromarray(sp, "RGBA"), (max(px, 0), max(py, 0)), (max(-px, 0), max(-py, 0)))
            frames.append(cv)
            a = np.array(cv)[..., 3] > 0
            x0, y0, x1, y1 = bbox(a)
            boxes.append([x0, y0, x1 - x0 + 1, y1 - y0 + 1])
        durs = [du[k - 1] for k in order]

        strip = Image.new("RGBA", (cw * len(frames), chh), (0, 0, 0, 0))
        for i, f in enumerate(frames):
            strip.alpha_composite(f, (i * cw, 0))
        strip.save(f"{OUT}/OMEN-{name}.png")
        bgc = Image.new("RGBA", (cw, chh), BG + (255,))
        pv = [Image.alpha_composite(bgc, f).convert("RGB").resize((cw * 2, chh * 2), Image.NEAREST) for f in frames]
        pv[0].save(f"{OUT}/preview/OMEN-{name}-2x.gif", save_all=True, append_images=pv[1:], duration=durs, loop=0)

        info = {"canvas": f"{cw}x{chh}", "frames": len(frames), "ms": durs, "scale": round(scale, 4),
                "ground_line_removed": bool(nline), "x_shift": shift, "silhouettes": boxes,
                "edge_touch": [i + 1 for i, (x, y, w, h) in enumerate(boxes) if x == 0 or y == 0 or x + w == cw or y + h == chh]}
        if "tip" in ex:
            f, jx, (jy0, jy1) = ex["tip"]
            a = np.array(frames[f - 1])[..., 3] > 0
            xs = np.where(a.any(0))[0]
            tipx = int(xs.max())
            ys = np.where(a[:, tipx - 2:tipx + 1].any(1))[0]
            info["tip"] = {"frame": f, "omen": [tipx, [int(ys.min()), int(ys.max())]],
                           "jin": [jx, [jy0, jy1]], "dx_vs_jin": tipx - jx}
        if name == "jump":
            info["foot_lift"] = [252 - (y + h) for x, y, w, h in boxes]
        report[name] = info
    with open(f"{OUT}/report.json", "w") as fp:
        json.dump(report, fp, ensure_ascii=False, indent=1)
    return report


if __name__ == "__main__":
    r = run()
    for k, v in r.items():
        print(k, json.dumps({kk: vv for kk, vv in v.items() if kk != "silhouettes"}, ensure_ascii=False))
