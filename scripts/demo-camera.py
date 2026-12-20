"""Turn ordinary footage into the demo's simulated drone camera clip.

Runs an object detector on the footage, draws its boxes, then cuts to NO SIGNAL
where the Pi fails. The detector is either the Pi's own YOLO11n or a YOLOv8 Open
Images model, which also knows trees and houses but is not on the Pi. The clip is
not labelled as simulated: tell whoever you show it to. No distances are drawn:
they need the Pi camera's own lens.

  python scripts/demo-camera.py IN.mp4 OUT.mp4 --model yolo11n.onnx --cut 30

Needs: pip install opencv-python-headless onnxruntime imageio-ffmpeg pillow
"""
import argparse, ast, subprocess, sys

import cv2
import imageio_ffmpeg
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageDraw, ImageFont

W, H, FPS = 1280, 960, 25
YOLO_SIZE, NMS_IOU = 416, 0.5  # as on the Pi; a model with a fixed input size uses its own
HOLD = 2  # keep a box this many missed detections, so it does not flicker
DETECT_EVERY = 3  # frames
YELLOW = (255, 220, 0)


def detector(model, min_conf):
    sess = ort.InferenceSession(model, providers=["CPUExecutionProvider"])
    inp, size = sess.get_inputs()[0].name, sess.get_inputs()[0].shape[-1]
    size = size if isinstance(size, int) else YOLO_SIZE
    names = ast.literal_eval(sess.get_modelmeta().custom_metadata_map["names"])

    def detect(rgb):
        r = size / W
        nh = round(H * r)
        top = (size - nh) // 2
        canvas = np.full((size, size, 3), 114, np.uint8)
        canvas[top:top + nh] = cv2.resize(rgb, (size, nh), interpolation=cv2.INTER_AREA)
        out = sess.run(None, {inp: (canvas.astype(np.float32).transpose(2, 0, 1) / 255)[None]})[0][0].T
        cls, conf = out[:, 4:].argmax(1), out[:, 4:].max(1)
        ok = conf > min_conf
        out, cls, conf = out[ok], cls[ok], conf[ok]
        if not len(out):
            return []
        xywh = np.stack([(out[:, 0] - out[:, 2] / 2) / r, (out[:, 1] - out[:, 3] / 2 - top) / r,
                         out[:, 2] / r, out[:, 3] / r], 1)
        keep = cv2.dnn.NMSBoxesBatched(xywh.tolist(), conf.tolist(), cls.tolist(), min_conf, NMS_IOU)
        return [(names[int(cls[i])], float(conf[i]), *xywh[i]) for i in np.array(keep).flatten()]

    return detect


def shared(a, b):
    iw = max(0, min(a[2] + a[4], b[2] + b[4]) - max(a[2], b[2]))
    ih = max(0, min(a[3] + a[5], b[3] + b[5]) - max(a[3], b[3]))
    return iw * ih


def overlap(a, b):
    return shared(a, b) / (a[4] * a[5] + b[4] * b[5] - shared(a, b))


def same_thing(a, b):
    """One box mostly inside another of the same kind: one object found twice."""
    return a[0] == b[0] and shared(a, b) > 0.7 * min(a[4] * a[5], b[4] * b[5])


def steady(tracks, found, conf):
    """A new object needs the full confidence, a known one 60% of it. tracks: [detection, misses]."""
    new, used = [], set()
    for old, misses in tracks:
        match = max((i for i, d in enumerate(found) if i not in used and d[0] == old[0]),
                    key=lambda i: overlap(old, found[i]), default=None)
        if match is not None and overlap(old, found[match]) > 0.3:
            used.add(match)
            new.append([found[match], 0])
        elif misses < HOLD:
            new.append([old, misses + 1])
    new += [[d, 0] for i, d in enumerate(found) if i not in used and d[1] >= conf]
    kept = []
    for t in new:  # known objects come first, so a box does not jump between two sizes
        if not any(same_thing(t[0], k[0]) for k in kept):
            kept.append(t)
    return kept


def crop(frame):
    """Centre crop to the Pi camera's 4:3 picture."""
    h, w = frame.shape[:2]
    s = max(W / w, H / h)
    f = cv2.resize(frame, (max(W, round(w * s)), max(H, round(h * s))),
                   interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC)
    y, x = (f.shape[0] - H) // 2, (f.shape[1] - W) // 2
    return cv2.cvtColor(f[y:y + H, x:x + W], cv2.COLOR_BGR2RGB)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("input")
    p.add_argument("output")
    p.add_argument("--model", required=True)
    p.add_argument("--start", type=float, default=0, help="skip this many seconds of the footage")
    p.add_argument("--cut", type=float, default=30, help="seconds of picture before the Pi fails")
    p.add_argument("--no-signal", type=float, default=180, help="seconds of NO SIGNAL afterwards")
    p.add_argument("--conf", type=float, default=0.45, help="lowest confidence shown (the Pi uses 0.45)")
    p.add_argument("--ignore", default="", help="labels to leave out when they are wrong, e.g. kite,bird")
    a = p.parse_args()

    cap = cv2.VideoCapture(a.input)
    src_fps = cap.get(cv2.CAP_PROP_FPS)
    if not cap.isOpened() or not src_fps:
        sys.exit(f"Cannot read {a.input}")
    length = cap.get(cv2.CAP_PROP_FRAME_COUNT) / src_fps - a.start
    if length < a.cut - 0.5:
        sys.exit(f"The footage has only {length:.1f} s after --start, but --cut needs {a.cut:g} s")

    detect = detector(a.model, a.conf * 0.6)
    font, small = ImageFont.load_default(size=32), ImageFont.load_default(size=32)
    big = ImageFont.load_default(size=72)
    ff = subprocess.Popen(
        [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
         "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "slow", "-pix_fmt", "yuv420p", "-crf", "26",
         "-movflags", "+faststart", a.output], stdin=subprocess.PIPE)

    cap.set(cv2.CAP_PROP_POS_MSEC, a.start * 1000)
    tracks, seen, read, frame, last = [], {}, 0, None, None
    for n in range(round(a.cut * FPS)):
        while read <= n * src_fps / FPS:  # footage frame rate -> FPS
            ok, f = cap.read()
            read += 1
            if ok:
                frame = f
        rgb = crop(frame)
        if n % DETECT_EVERY == 0:
            found = [d for d in detect(rgb) if d[0] not in a.ignore.split(",")]
            tracks = steady(tracks, found, a.conf)
            for d, _ in tracks:
                seen[d[0]] = seen.get(d[0], 0) + 1
        img = Image.fromarray(rgb)
        d = ImageDraw.Draw(img)
        for (name, conf, x, y, bw, bh), _ in tracks:
            d.rectangle((x, y, x + bw, y + bh), outline=YELLOW, width=4)
            label = f"{name} {conf:.0%}"
            # above the box, so it does not hide a small object
            at = (max(4, min(x, W - d.textlength(label, font) - 8)), y - 42 if y > 46 else y + 6)
            d.text(at, label, fill=YELLOW, font=font, stroke_width=3, stroke_fill=(0, 0, 0))
        last = np.asarray(img)
        ff.stdin.write(last.tobytes())

    rng = np.random.default_rng(1)
    for _ in range(round(0.6 * FPS)):  # the link breaking up
        g = last.copy()
        for y in range(0, H, 32):
            g[y:y + 32] = np.roll(g[y:y + 32], int(rng.integers(-120, 120)), axis=1)
        ff.stdin.write(g.tobytes())
    img = Image.new("RGB", (W, H), (12, 12, 12))
    d = ImageDraw.Draw(img)
    d.text((W / 2, H / 2 - 28), "NO SIGNAL", fill=(255, 255, 255), font=big, anchor="mm")
    d.text((W / 2, H / 2 + 44), "Camera disconnected", fill=(170, 170, 170), font=small, anchor="mm")
    for _ in range(round(a.no_signal * FPS)):
        ff.stdin.write(img.tobytes())
    ff.stdin.close()
    if ff.wait():
        sys.exit("ffmpeg failed")
    print(f"Wrote {a.output}: {a.cut:g} s of picture, then NO SIGNAL")
    print("Detected:", ", ".join(f"{k} ({v}x)" for k, v in sorted(seen.items(), key=lambda kv: -kv[1])) or "nothing")


if __name__ == "__main__":
    main()
