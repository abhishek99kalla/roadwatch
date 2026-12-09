import json
import re
import sys
import traceback
from contextlib import redirect_stdout
from io import BytesIO
from pathlib import Path

from PIL import Image


CLASS_INFO = {
    "D00": "Longitudinal crack",
    "D10": "Transverse crack",
    "D20": "Alligator crack",
    "D40": "Pothole",
}


def main():
    if len(sys.argv) != 2:
        raise ValueError("Expected the model checkpoint path.")

    model_path = Path(sys.argv[1])
    if not model_path.is_file():
        raise FileNotFoundError(f"Model checkpoint not found: {model_path}")

    image_bytes = sys.stdin.buffer.read()
    if not image_bytes:
        raise ValueError("No image data received.")

    image = Image.open(BytesIO(image_bytes)).convert("RGB")
    image_width, image_height = image.size

    with redirect_stdout(sys.stderr):
        from ultralytics import YOLO

        model = YOLO(str(model_path))
        result = model.predict(image, imgsz=640, conf=0.25, device="cpu", verbose=False)[0]

    detections = []
    if result.boxes is not None:
        for box in result.boxes:
            class_id = int(box.cls.item())
            raw_name = str(result.names[class_id])
            match = re.search(r"D\s*(00|10|20|40)", raw_name, re.IGNORECASE)
            if not match:
                continue

            code = "D" + match.group(1)
            coordinates = [round(float(value), 2) for value in box.xyxy[0].tolist()]
            detections.append({
                "code": code,
                "label": CLASS_INFO[code],
                "confidence": round(float(box.conf.item()), 4),
                "box": coordinates,
            })

    detections.sort(key=lambda item: item["confidence"], reverse=True)
    print(json.dumps({
        "model": "YOLO11s · RDD2022",
        "imageWidth": image_width,
        "imageHeight": image_height,
        "detections": detections,
    }))


if __name__ == "__main__":
    try:
        main()
    except ModuleNotFoundError as error:
        print(f"AI_RUNTIME_DEPENDENCY: {error}", file=sys.stderr)
        sys.exit(3)
    except Exception:
        traceback.print_exc(file=sys.stderr)
        sys.exit(1)
