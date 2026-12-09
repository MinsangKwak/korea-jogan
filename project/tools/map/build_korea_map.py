"""통계청(KOSTAT) 2018 시도 경계 GeoJSON을 첫 화면 지역 지도 SVG 조각으로 줄인다.

사용: python project/tools/map/build_korea_map.py skorea-provinces-2018-geo.json > out.svg
- 원본: https://github.com/southkorea/southkorea-maps (kostat/2018, "Free to share or remix")
- 빌드 때마다 돌리지 않는다. 결과 SVG를 index.html에 그대로 넣어 둔다.
"""
from __future__ import annotations

import json
import math
import sys

SHORT = {"11": "서울", "21": "부산", "22": "대구", "23": "인천", "24": "광주", "25": "대전", "26": "울산", "29": "세종",
         "31": "경기", "32": "강원", "33": "충북", "34": "충남", "35": "전북", "36": "전남", "37": "경북", "38": "경남", "39": "제주"}
WIDTH = 400
TOLERANCE = 0.9
MIN_AREA = 6.0
# 독도·울릉도는 작아도 남긴다
KEEP_LON = 130.5


def project(lon: float, lat: float) -> tuple[float, float]:
    k = math.cos(math.radians(36))
    return lon * k, -lat


def simplify(points: list[tuple[float, float]], tol: float) -> list[tuple[float, float]]:
    if len(points) < 3:
        return points
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = points[a]
        bx, by = points[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1e-9
        far, idx = -1.0, -1
        for i in range(a + 1, b):
            px, py = points[i]
            d = abs(dy * px - dx * py + bx * ay - by * ax) / norm if (dx or dy) else math.hypot(px - ax, py - ay)
            if d > far:
                far, idx = d, i
        if far > tol and idx > 0:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(points, keep) if k]


def area(points: list[tuple[float, float]]) -> float:
    return abs(sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(points, points[1:] + points[:1]))) / 2


def main(path: str) -> None:
    data = json.load(open(path, encoding="utf-8"))
    rings = []
    for feature in data["features"]:
        geometry = feature["geometry"]
        polys = [geometry["coordinates"]] if geometry["type"] == "Polygon" else geometry["coordinates"]
        for poly in polys:
            rings.append((feature["properties"]["code"], [project(x, y) for x, y in poly[0]], poly[0][0][0]))
    xs = [x for _, ring, _ in rings for x, _ in ring]
    ys = [y for _, ring, _ in rings for _, y in ring]
    scale = WIDTH / (max(xs) - min(xs))
    height = round((max(ys) - min(ys)) * scale)
    left, top = min(xs), min(ys)
    out: dict[str, list[str]] = {}
    for code, ring, lon in rings:
        pts = [((x - left) * scale, (y - top) * scale) for x, y in ring]
        if area(pts) < MIN_AREA and lon < KEEP_LON:
            continue
        thin = [pts[0]]
        for point in pts[1:]:
            if math.hypot(point[0] - thin[-1][0], point[1] - thin[-1][1]) > 0.4:
                thin.append(point)
        pts = simplify(thin, TOLERANCE)
        if len(pts) < 3:
            continue
        d = "M" + "L".join(f"{x:.1f} {y:.1f}".replace(".0 ", " ") for x, y in pts) + "Z"
        out.setdefault(code, []).append(d)
    print(f'<svg class="kmap" viewBox="0 0 {WIDTH} {height}" role="img" aria-labelledby="kmapTitle">')
    print('<title id="kmapTitle">17개 시도 지도</title>')
    for code in sorted(out):
        name = SHORT[code]
        print(f'<path class="kmap__area" data-region="{name}" d="{"".join(out[code])}"/>')
    print("</svg>")


if __name__ == "__main__":
    main(sys.argv[1])
