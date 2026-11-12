"""Langkah 3 kalibrasi: cari bobot metrik dan ambang tiap level terhadap target SSIMULACRA2.
Pakai: python3 scripts/calibrate/fit.py <folder-kerja>"""
import json, os, sys, itertools
import numpy as np

rows = json.load(open(os.path.join(sys.argv[1], 'scored.json')))
TARGETS = {'best': (85, '4:4:4'), 'high': (78, '4:2:0'), 'medium': (70, '4:2:0')}
OK = 0.95
KEYS = ('ym', 'yp', 'om', 'op', 'hm', 'hp', 'cm', 'cp')
STEP = 8  # resolusi bobot 1/8  # porsi gambar yang harus memenuhi target

def table(sub):
    imgs = sorted({r['image'] for r in rows})
    qs = sorted({r['q'] for r in rows})
    idx = {(r['image'], r['q']): r for r in rows if r['sub'] == sub}
    f = lambda k: np.array([[idx[(i, q)][k] for q in qs] for i in imgs])
    return imgs, np.array(qs), {k: f(k) for k in KEYS + ('s2', 'bytes')}

def pick(score, T):
    """indeks kualitas terendah dengan skor >= T (terakhir bila tak ada)"""
    ok = score >= T
    return np.where(ok.any(1), ok.argmax(1), score.shape[1] - 1)

def evaluate(t, w, S, mask=None, T=None):
    score = sum(w[k] * t[k] for k in w)
    n = score.shape[0]
    rows_ = np.arange(n)
    m = np.ones(n, bool) if mask is None else mask
    if T is None:
        lo, hi = 0.80, 1.0  # ambang terendah yang memenuhi OK (biseksi; tingkat lolos hampir monoton)
        for _ in range(12):
            T = (lo + hi) / 2
            if (t['s2'][rows_, pick(score, T)][m] >= S).mean() >= OK: hi = T
            else: lo = T
        T = round(hi + 0.0005, 3)
    sel = pick(score, T)
    s2 = t['s2'][rows_, sel]
    return T, sel, s2, t['bytes'][rows_, sel]

def simplex(n, total):
    if n == 1: yield (total,); return
    for i in range(total + 1):
        for rest in simplex(n - 1, total - i): yield (i,) + rest
grid = [{k: v / STEP for k, v in zip(KEYS, c) if v} for c in simplex(len(KEYS), STEP)]
OLD = dict(ym=.7, yp=.3)
report = {}
tabs = {sub: table(sub) for sub in ('4:4:4', '4:2:0')}
# Satu set bobot untuk semua level: minimalkan total byte relatif terhadap oracle.
def cost(w, mask=None):
    c = 0
    for lv, (S, sub) in TARGETS.items():
        imgs, qs, t = tabs[sub]
        T, sel, s2, by = evaluate(t, w, S, mask)
        m = np.ones(len(imgs), bool) if mask is None else mask
        osel = pick(t['s2'], S)
        c += (by[m] / t['bytes'][np.arange(len(imgs)), osel][m]).mean()
    return c
best = min(grid, key=cost)
print('bobot terbaik', best, 'biaya', round(cost(best), 3), '| lama', round(cost(OLD), 3))
imgs = tabs['4:4:4'][0]
kod = np.array([i.startswith('kodak') for i in imgs])
for name, tr in (('latih Kodak -> uji lainnya', kod), ('latih lainnya -> uji Kodak', ~kod)):
    wb = min(grid, key=lambda w: cost(w, tr))
    line = []
    for lv, (S, sub) in TARGETS.items():
        _, _, t = tabs[sub]
        T, *_ = evaluate(t, wb, S, tr)
        _, sel, s2, by = evaluate(t, wb, S, None, T)
        line.append(f"{lv}: T={T:.4f} uji lolos {(s2[~tr] >= S).mean():.0%} min {s2[~tr].min():.1f}")
    print(name, wb, ' | '.join(line))
for label, w in (('BARU', best), ('LAMA', OLD)):
    for lv, (S, sub) in TARGETS.items():
        imgs, qs, t = tabs[sub]
        T, sel, s2, by = evaluate(t, w, S)
        osel = pick(t['s2'], S)
        ob = t['bytes'][np.arange(len(imgs)), osel]
        print(f"{label} {lv:6s} S>={S} T={T:.4f} Q median {int(np.median(qs[sel]))} [{qs[sel].min()}-{qs[sel].max()}] s2 mean {s2.mean():.1f} sd {s2.std():.1f} min {s2.min():.1f} | byte vs oracle x{(by/ob).mean():.2f}")
        if label == 'BARU': report[lv] = dict(target=round(float(T), 4), s2_target=S, s2_mean=round(float(s2.mean()), 1), s2_min=round(float(s2.min()), 1), s2_sd=round(float(s2.std()), 1), q_median=int(np.median(qs[sel])), overhead=round(float((by/ob).mean()), 2))
json.dump(dict(weights=best, levels=report, images=len(imgs)), open(os.path.join(sys.argv[1], 'fit.json'), 'w'), indent=1)
