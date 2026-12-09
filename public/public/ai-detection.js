'use strict';

let rwAIActiveStream = null;
let rwAIFile = null;
let rwAICurrentDetection = null;
let rwAIScanVersion = 0;

function rwAIAPIUrl(path) {
  const isLoopback = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  return isLoopback ? `http://${window.location.hostname}:3000${path}` : path;
}

const rwAIClasses = {
  D00: { label: 'Longitudinal crack', department: 'Municipal Surface & Sealing Division', severity: 'Low' },
  D10: { label: 'Transverse crack', department: 'Municipal Surface & Sealing Division', severity: 'Low' },
  D20: { label: 'Alligator crack', department: 'Asansol Municipal Sub-Base Engineering', severity: 'Medium' },
  D40: { label: 'Pothole', department: 'PWD Road Maintenance & Asphalt Wing', severity: 'High' },
};

window.rwFormatNowIST = function () {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute} IST`;
};

function rwAISetMessage(message) {
  const element = document.getElementById('rw-detection-message');
  if (!element) return;
  element.textContent = message;
  element.classList.remove('rw-hidden');
}

function rwAIClearForm() {
  ['rw-ai-rdd', 'rw-ai-confidence', 'rw-ai-ward', 'rw-ai-gps', 'rw-ai-timestamp', 'rw-ai-dept', 'rw-ai-desc']
    .forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('rw-ai-severity').value = 'Medium';
}

function rwAIGetCurrentPosition() {
  return new Promise(resolve => {
    if (!navigator.geolocation) {
      resolve({ position: null, error: 'This browser does not support location access.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      position => resolve({ position, error: null }),
      error => {
        const messages = {
          1: 'Location permission was denied. Allow location access for localhost in your browser site settings.',
          2: 'The device could not determine a location. Turn on Windows Location services and check that Wi-Fi or location access is available.',
          3: 'Location lookup timed out. Check Windows Location services and try scanning again.',
        };
        resolve({ position: null, error: messages[error.code] || 'Could not get the device location.' });
      },
      { enableHighAccuracy: false, maximumAge: 0, timeout: 20000 },
    );
  });
}

function rwAISetLocation(position) {
  const locationField = document.getElementById('rw-ai-ward');
  const gpsField = document.getElementById('rw-ai-gps');
  if (!position) {
    locationField.value = '';
    gpsField.value = '';
    return false;
  }
  const { latitude, longitude, accuracy } = position.coords;
  locationField.value = 'Looking up street or area…';
  gpsField.value = `${latitude.toFixed(6)}, ${longitude.toFixed(6)} (±${Math.round(accuracy)} m)`;
  return true;
}

async function rwAIReverseGeocode(position) {
  const { latitude, longitude } = position.coords;
  const params = new URLSearchParams({ lat: String(latitude), lon: String(longitude) });
  const response = await fetch(rwAIAPIUrl(`/api/geocode?${params}`));
  let result;
  try { result = await response.json(); }
  catch { throw new Error('The address lookup returned an invalid response.'); }
  if (!response.ok) throw new Error(result.error || 'Could not look up this address.');
  if (typeof result.location !== 'string' || !result.location.trim()) {
    throw new Error('No street or area name was found for these coordinates.');
  }
  return result.location;
}

function rwAILoadImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('The image could not be previewed.'));
    };
    image.src = url;
  });
}

async function rwAIRenderDetections(file, result) {
  const image = await rwAILoadImage(file);
  const canvas = document.getElementById('rw-yolo-canvas');
  const ctx = canvas.getContext('2d');
  const scale = Math.min(1, 1280 / image.naturalWidth, 720 / image.naturalHeight);
  canvas.width = Math.round(image.naturalWidth * scale);
  canvas.height = Math.round(image.naturalHeight * scale);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);

  for (const detection of result.detections) {
    const [x1, y1, x2, y2] = detection.box;
    const left = x1 * scale, top = y1 * scale;
    const width = (x2 - x1) * scale, height = (y2 - y1) * scale;
    const title = `${detection.code} ${detection.label} ${(detection.confidence * 100).toFixed(1)}%`;
    ctx.font = 'bold 14px sans-serif';
    const labelWidth = ctx.measureText(title).width + 12;
    ctx.strokeStyle = '#B91C1C';
    ctx.lineWidth = Math.max(2, 3 * scale);
    ctx.strokeRect(left, top, width, height);
    ctx.fillStyle = '#B91C1C';
    ctx.fillRect(left, Math.max(0, top - 24), labelWidth, 24);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(title, left + 6, Math.max(16, top - 7));
  }

  document.getElementById('rw-empty-preview').classList.add('rw-hidden');
  canvas.classList.remove('rw-hidden');
}

function rwAIFillReport(detection, position) {
  const info = rwAIClasses[detection.code];
  const percent = (detection.confidence * 100).toFixed(1);
  document.getElementById('rw-ai-rdd').value = `${info.label} (${detection.code})`;
  document.getElementById('rw-ai-severity').value = info.severity;
  document.getElementById('rw-ai-confidence').value = `${percent}%`;
  document.getElementById('rw-ai-timestamp').value = rwFormatNowIST();
  document.getElementById('rw-ai-dept').value = info.department;
  document.getElementById('rw-ai-desc').value =
    `YOLO11s detected ${info.label} (${detection.code}) with ${percent}% confidence. ` +
    'Severity is a rule-based suggestion; verify the damage on site.';
  rwAISetLocation(position);
}

window.rwApplyAutoDetection = async function (sourceLabel, file) {
  const scanVersion = ++rwAIScanVersion;
  rwAIFile = null;
  rwAICurrentDetection = null;
  if (!file) {
    rwAISetMessage('No image was captured. Capture a camera frame or choose an image file to scan.');
    return;
  }
  if ((file.type && !file.type.startsWith('image/')) || file.size > 15 * 1024 * 1024) {
    rwAIClearForm();
    document.getElementById('rw-autofill-status').textContent = 'Choose a valid image';
    rwAISetMessage(file.size > 15 * 1024 * 1024
      ? 'Choose an image smaller than 15 MB.'
      : 'Choose a valid image file.');
    return;
  }
  rwAIFile = file;
  rwAICurrentDetection = null;
  rwAIClearForm();
  document.getElementById('rw-ai-confirm-banner').classList.add('rw-hidden');
  document.getElementById('rw-detection-message').classList.add('rw-hidden');
  document.getElementById('rw-autofill-status').textContent = 'Scanning image…';
  document.getElementById('rw-canvas-source').textContent = `YOLO11s · RDD2022 · ${sourceLabel}`;
  document.getElementById('rw-canvas-info').textContent = 'Running YOLO11s inference…';
  document.getElementById('rw-metric-class').textContent = 'Analyzing…';

  const locationPromise = rwAIGetCurrentPosition();
  try {
    const formData = new FormData();
    formData.append('image', file, file.name || 'road-image.jpg');
    const response = await fetch(rwAIAPIUrl('/api/detect'), { method: 'POST', body: formData });
    let result;
    try { result = await response.json(); }
    catch { throw new Error('The server returned an invalid response. Check that RoadWatch is running, then try again.'); }
    if (!response.ok) throw new Error(result.error || 'AI inference failed.');
    if (!Array.isArray(result.detections)) throw new Error('The AI service returned an invalid detection result.');
    if (scanVersion !== rwAIScanVersion) return;

    await rwAIRenderDetections(file, result);
    const locationResult = await locationPromise;
    if (scanVersion !== rwAIScanVersion) return;
    const location = locationResult.position;
    const locationReady = rwAISetLocation(location);
    const status = document.getElementById('rw-autofill-status');
    const metric = document.getElementById('rw-metric-class');
    const canvasInfo = document.getElementById('rw-canvas-info');

    if (!result.detections.length) {
      rwAICurrentDetection = null;
      rwAIClearForm();
      metric.textContent = 'No damage detected';
      canvasInfo.textContent = 'No RDD2022 classes found in this image';
      status.textContent = 'No damage detected';
      rwAISetMessage('No road damage was detected above the model confidence threshold. Try a clearer, closer road-surface photo.');
      return;
    }

    rwAICurrentDetection = result.detections[0];
    rwAIFillReport(rwAICurrentDetection, location);
    let addressReady = false;
    if (locationReady) {
      try {
        const address = await rwAIReverseGeocode(location);
        if (scanVersion !== rwAIScanVersion) return;
        document.getElementById('rw-ai-ward').value = address;
        addressReady = true;
      } catch (error) {
        console.warn('Could not resolve the current GPS coordinates to an address:', error);
        document.getElementById('rw-ai-ward').value = 'GPS location (see coordinates)';
      }
    }
    const detectionCount = result.detections.length;
    metric.textContent = `${rwAICurrentDetection.code} · ${(rwAICurrentDetection.confidence * 100).toFixed(1)}%`;
    canvasInfo.textContent = `${detectionCount} detection${detectionCount === 1 ? '' : 's'} · ${rwAICurrentDetection.label}`;
    status.textContent = locationReady ? 'Details auto-filled' : 'Enable GPS to submit location';
    if (!locationReady) {
      rwAISetMessage(`Damage detection completed, but location is unavailable. ${locationResult.error} The device may provide approximate coordinates rather than a street address.`);
    } else if (!addressReady) {
      rwAISetMessage('GPS coordinates were captured, but the street or area name could not be looked up. The coordinates are shown in the GPS field.');
    }
  } catch (error) {
    if (scanVersion !== rwAIScanVersion) return;
    document.getElementById('rw-autofill-status').textContent = 'Scan failed';
    document.getElementById('rw-metric-class').textContent = 'Inference unavailable';
    document.getElementById('rw-canvas-info').textContent = 'The image was not classified';
    rwAISetMessage(error.message || 'AI inference failed. Check the configured model endpoint and server, then try again.');
  }
};

window.rwOpenCamera = async function () {
  const cameraBox = document.getElementById('rw-live-camera-box');
  const video = document.getElementById('rw-live-video');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    rwAISetMessage(window.isSecureContext
      ? 'This browser does not support live camera access. Choose a road image instead.'
      : 'Camera access requires HTTPS or localhost. Open the secure RoadWatch address, then try again.');
    document.getElementById('rw-camera-fallback-input').click();
    return;
  }

  if (!window.isSecureContext) {
    rwAISetMessage('Camera access requires HTTPS or localhost. Open the secure RoadWatch address, then try again.');
    return;
  }

  rwAISetMessage('Waiting for camera permission. Allow camera access in the browser prompt.');
  try {
    window.rwCloseCamera();
    rwAIActiveStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false,
    });
    video.srcObject = rwAIActiveStream;
    video.muted = true;
    video.playsInline = true;
    cameraBox.classList.remove('rw-hidden');
    await video.play();
    document.getElementById('rw-detection-message').classList.add('rw-hidden');
  } catch (error) {
    window.rwCloseCamera();
    const messages = {
      NotAllowedError: 'Camera permission is blocked. Allow camera access for this site in your browser’s address-bar site settings, then try again.',
      PermissionDeniedError: 'Camera permission is blocked. Allow camera access for this site in your browser’s address-bar site settings, then try again.',
      NotFoundError: 'No camera was found. Connect or enable a camera, or use Choose file.',
      NotReadableError: 'The camera is busy or unavailable. Close apps using it (such as Zoom or Teams), then try again.',
      AbortError: 'The camera could not start. Close other camera apps and try again.',
      SecurityError: 'The browser blocked camera access. Use HTTPS or localhost and allow camera permission for this site.',
    };
    const message = messages[error && error.name]
      || `Could not start the camera${error && error.message ? `: ${error.message}` : ''}. Allow site camera permission or use Choose file.`;
    rwAISetMessage(message);
  }
};

window.rwCaptureLiveFrame = function () {
  const video = document.getElementById('rw-live-video');
  if (!video || !video.videoWidth) {
    rwAISetMessage('The camera has not produced a frame yet. Wait for the preview or choose an image file.');
    return;
  }
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  canvas.toBlob(blob => {
    if (!blob) {
      rwAISetMessage('Could not capture the camera frame. Please try again.');
      return;
    }
    window.rwCloseCamera();
    window.rwApplyAutoDetection('Camera Capture', new File([blob], 'camera-capture.jpg', { type: 'image/jpeg' }));
  }, 'image/jpeg', 0.9);
};

window.rwCloseCamera = function () {
  const video = document.getElementById('rw-live-video');
  if (rwAIActiveStream) {
    rwAIActiveStream.getTracks().forEach(track => track.stop());
    rwAIActiveStream = null;
  }
  if (video) video.srcObject = null;
  document.getElementById('rw-live-camera-box').classList.add('rw-hidden');
};

window.rwHandleFileSelected = function (event) {
  const file = event.target && event.target.files && event.target.files[0];
  if (!file) return;
  window.rwCloseCamera();
  window.rwApplyAutoDetection(`Image: ${file.name}`, file);
  event.target.value = '';
};

window.rwSubmitAiReport = function (event) {
  event.preventDefault();
  if (!rwAICurrentDetection || !rwAIFile) {
    rwAISetMessage('Scan an image with a detected road defect before submitting a report.');
    return;
  }
  const report = {
    id: `RW-${Date.now()}`,
    type: rwAIClasses[rwAICurrentDetection.code].label,
    rddCode: rwAICurrentDetection.code,
    severity: document.getElementById('rw-ai-severity').value,
    confidence: document.getElementById('rw-ai-confidence').value,
    gps: document.getElementById('rw-ai-gps').value,
    ward: document.getElementById('rw-ai-ward').value,
    timestamp: document.getElementById('rw-ai-timestamp').value,
    department: document.getElementById('rw-ai-dept').value,
    description: document.getElementById('rw-ai-desc').value,
    status: 'New',
  };
  window.reports.unshift(report);
  document.getElementById('rw-autofill-status').textContent = 'Saved in this browser session';
  document.getElementById('rw-ai-confirm-text').textContent =
    `Report ${report.id} (${report.type} · ${report.severity} suggested) saved in this browser session.`;
  document.getElementById('rw-ai-confirm-banner').classList.remove('rw-hidden');
};

window.addEventListener('DOMContentLoaded', () => {
  document.getElementById('rw-ai-timestamp').value = '';
  document.getElementById('rw-metric-class').textContent = 'Awaiting input';
  document.getElementById('rw-autofill-status').textContent = 'Waiting for photo';
});
