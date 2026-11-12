"""Langkah 2 kalibrasi: nilai tiap JPEG dengan SSIMULACRA2 (pip install ssimulacra2).
Pakai: python3 scripts/calibrate/score.py <folder-gambar> <folder-kerja>"""
import json, os, sys
from concurrent.futures import ProcessPoolExecutor
from ssimulacra2 import compute_ssimulacra2

src, work = sys.argv[1:3]
rows = json.load(open(os.path.join(work, 'components.json')))

def one(r):
    return compute_ssimulacra2(os.path.join(src, r['image']), os.path.join(work, 'jpg', r['jpg']))

if __name__ == '__main__':
    with ProcessPoolExecutor() as ex:
        for r, s in zip(rows, ex.map(one, rows, chunksize=8)):
            r['s2'] = s
    json.dump(rows, open(os.path.join(work, 'scored.json'), 'w'))
    print(len(rows), 'baris')
