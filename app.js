'use strict';
/* Video Editor - Cắt ghép video trên điện thoại (PWA, chạy hoàn toàn trên máy).
   Không backend, không key, không thư viện ngoài. */

// ---------- Lấy phần tử ----------
const $ = (id) => document.getElementById(id);
const videoEl = $('videoEl');
const canvas = $('previewCanvas');
const ctx = canvas.getContext('2d');
const playBtn = $('playBtn');
const playIcon = $('playIcon');
const pauseIcon = $('pauseIcon');
const timeLabel = $('timeLabel');
const resLabel = $('resLabel');
const timelineEl = $('timeline');
const rulerEl = $('ruler');
const segmentsRow = $('segmentsRow');
const playheadEl = $('playhead');
const timelineWrap = $('timelineWrap');
const panelWrap = $('panelWrap');
const toolbar = $('toolbar');
const toastEl = $('toast');
const exportModal = $('exportModal');
const exportProgress = $('exportProgress');
const exportBar = $('exportBar');
const exportLabel = $('exportLabel');
const exportBtn = $('exportBtn');
const exportDone = $('exportDone');
const downloadLink = $('downloadLink');
const videoInput = $('videoInput');
const musicInput = $('musicInput');
const extractInput = $('extractInput');
const extractVideoEl = $('extractVideoEl');
const extractBtn = $('extractBtn');
const extractProgress = $('extractProgress');
const extractBar = $('extractBar');
const extractLabel = $('extractLabel');
const cancelExtractBtn = $('cancelExtractBtn');
const extractDone = $('extractDone');
const extractDoneText = $('extractDoneText');
const extractDownloadLink = $('extractDownloadLink');
const undoBtn = $('undoBtn');
const redoBtn = $('redoBtn');
const ratioBtns = $('ratioBtns');
const rotateBtn = $('rotateBtn');
const flipBtn = $('flipBtn');
const frameInfo = $('frameInfo');
const emptyState = $('emptyState');

const PALETTE = ['#dbeafe', '#ffe4e6', '#fef3c7', '#e0e7ff', '#d1fae5', '#f3e8ff'];
const TEXT_COLORS = ['#FFFFFF', '#000000', '#FFD60A', '#FF3B30', '#34C759', '#0A84FF', '#FF375F', '#FF9500'];

// ---------- Trạng thái ----------
let videoReady = false;
let videoDuration = 0;
let videoWidth = 0;
let videoHeight = 0;
let videoFileName = '';
let videoObjectURL = '';

let segments = [];          // [{srcStart, srcEnd}] theo giây của video gốc
let selectedSegment = 0;
let curSegIdx = 0;          // đoạn video đang phát
let speed = 1;
let timelineTime = 0;       // vị trí đầu phát theo giây timeline
let playing = false;
let isExporting = false;
let exportCancelled = false;
let exportMime = '';
let exportBeginDone = false;
let recorder = null;
let recChunks = [];

// Tách âm thanh từ video (kiểu CapCut)
let extractSource = null;
let extractGain = null;
let extractDest = null;
let extracting = null;   // {fileName, duration, recorder, chunks, mime, ext, rafId, done}
let extractObjectURL = '';

let texts = [];             // {id, text, start, end, position, align, size, color, anim}
let selectedTextId = null;
let textIdCounter = 1;

// Khung hình: tỉ lệ + xoay/lật (kiểu CapCut)
let ratio = 'original';     // 'original' | '9:16' | '16:9' | '1:1'
let rotation = 0;           // số lần xoay 90° (0-3)
let flipH = false;

// Lịch sử Hoàn tác / Làm lại
let history = [];
let historyIdx = -1;

let filterState = { brightness: 1, contrast: 1, saturate: 1, grayscale: 0, sepia: 0, hueRotate: 0 };
let activePreset = 'Gốc';

let volume = 1;
let muted = false;
let music = null;           // {name, buffer, volume, loop, source, offset, startedAt, startOffset, playing}

// Web Audio
let audioCtx = null;
let videoSource = null;
let videoGain = null;
let musicGain = null;
let masterGain = null;
let mediaDest = null;

let activeTool = null;
let toastTimer = null;

// ---------- Tiện ích ----------
function fmt(s) {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return m + ':' + String(sec).padStart(2, '0');
}

function fmt1(s) {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return m + ':' + sec.toFixed(1).padStart(4, '0');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function toast(msg) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
}

// ---------- Âm thanh (Web Audio) ----------
async function ensureAudio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    audioCtx = new AC();
    // Chỉ gọi createMediaElementSource 1 lần cho 1 thẻ video (đổi src vẫn dùng được).
    videoSource = audioCtx.createMediaElementSource(videoEl);
    videoGain = audioCtx.createGain();
    musicGain = audioCtx.createGain();
    masterGain = audioCtx.createGain();
    mediaDest = audioCtx.createMediaStreamDestination();
    videoSource.connect(videoGain);
    videoGain.connect(masterGain);
    musicGain.connect(masterGain);
    masterGain.connect(audioCtx.destination);
    masterGain.connect(mediaDest);
    applyVolume();
  }
  // Chờ context chạy hẳn rồi mới phát video: trên Safari, video nối vào
  // context đang tạm dừng sẽ không tải/phát được (màn hình đen).
  if (audioCtx.state === 'suspended') {
    try { await audioCtx.resume(); } catch (e) {}
  }
  return audioCtx.state === 'running';
}

function applyVolume() {
  if (!audioCtx || !videoGain) return;
  videoGain.gain.value = muted ? 0 : volume;
}

// ---------- Mô hình đoạn video / timeline ----------
function segLen(seg) { return (seg.srcEnd - seg.srcStart) / speed; }

function totalDuration() {
  return segments.reduce((a, s) => a + segLen(s), 0);
}

function segTimelineStart(i) {
  let t = 0;
  for (let j = 0; j < i; j++) t += segLen(segments[j]);
  return t;
}

// timelineTime -> {index, source}
function timelineToSource(t) {
  const total = totalDuration();
  t = Math.max(0, Math.min(t, total));
  let acc = 0;
  for (let i = 0; i < segments.length; i++) {
    const len = segLen(segments[i]);
    if (t <= acc + len || i === segments.length - 1) {
      const local = Math.max(0, Math.min(t - acc, len));
      return { index: i, source: segments[i].srcStart + local * speed };
    }
    acc += len;
  }
  const last = segments[segments.length - 1];
  return { index: segments.length - 1, source: last.srcEnd };
}

// (segmentIndex, sourceTime) -> timelineTime
function sourceToTimeline(index, source) {
  const seg = segments[index];
  if (!seg) return 0;
  const local = Math.max(0, Math.min(source - seg.srcStart, seg.srcEnd - seg.srcStart));
  return segTimelineStart(index) + local / speed;
}

function seekToTimeline(t) {
  if (!videoReady) return;
  const total = totalDuration();
  t = Math.max(0, Math.min(t, total));
  timelineTime = t;
  const pos = timelineToSource(t);
  curSegIdx = pos.index;
  selectedSegment = pos.index;
  videoEl.currentTime = pos.source;
  updateTimeLabel();
  renderTimeline();
  updateTrimUI();
}

// ---------- Phát / tạm dừng ----------
async function play() {
  if (!videoReady) return;
  await ensureAudio();
  if (timelineTime >= totalDuration() - 0.01) seekToTimeline(0);
  const pos = timelineToSource(timelineTime);
  curSegIdx = pos.index;
  videoEl.playbackRate = speed;
  if (Math.abs(videoEl.currentTime - pos.source) > 0.3) {
    videoEl.currentTime = pos.source;
  }
  const p = videoEl.play();
  if (p && p.catch) p.catch(() => toast('Không phát được video. Hãy chạm lại nút phát.'));
  playing = true;
  startMusic();
  updatePlayBtn();
}

function pausePlayback() {
  playing = false;
  videoEl.pause();
  updatePlayBtn();
}

function togglePlay() {
  if (!videoReady) return;
  if (playing) {
    pausePlayback();
    pauseMusic();
  } else {
    play();
  }
}

function updatePlayBtn() {
  playIcon.classList.toggle('hidden', playing);
  pauseIcon.classList.toggle('hidden', !playing);
}

videoEl.addEventListener('ended', () => {
  if (playing) {
    timelineTime = totalDuration();
    pausePlayback();
    pauseMusic();
    updateTimeLabel();
    renderTimeline();
  }
});

// ---------- Vòng lặp vẽ ----------
function tick() {
  requestAnimationFrame(tick);
  if (!videoReady) return;
  if (playing) {
    if (!videoEl.seeking) {
      const seg = segments[curSegIdx];
      if (seg && videoEl.currentTime >= seg.srcEnd - 0.03) {
        if (curSegIdx < segments.length - 1) {
          curSegIdx++;
          videoEl.currentTime = segments[curSegIdx].srcStart;
        } else {
          timelineTime = totalDuration();
          if (isExporting) {
            finishExport();
          } else {
            pausePlayback();
            pauseMusic();
          }
          updateTimeLabel();
          renderTimeline();
        }
      }
    }
    if (playing) {
      timelineTime = sourceToTimeline(curSegIdx, videoEl.currentTime);
    }
  }
  drawFrame();
  updatePlayhead();
  if (isExporting) updateExportUI();
}

function updateTimeLabel() {
  timeLabel.textContent = fmt(timelineTime) + ' / ' + fmt(totalDuration());
}

let lastTimeStr = '';
function updatePlayhead() {
  if (!videoReady) return;
  const total = totalDuration();
  const pct = total > 0 ? (timelineTime / total * 100) : 0;
  playheadEl.style.left = pct + '%';
  const s = fmt(timelineTime) + ' / ' + fmt(total);
  if (s !== lastTimeStr) {
    lastTimeStr = s;
    timeLabel.textContent = s;
  }
}

// ---------- Vẽ khung hình + chữ ----------
function buildFilterString() {
  const f = filterState;
  if (f.brightness === 1 && f.contrast === 1 && f.saturate === 1 &&
      f.grayscale === 0 && f.sepia === 0 && f.hueRotate === 0) return 'none';
  return 'brightness(' + f.brightness + ') contrast(' + f.contrast + ') saturate(' +
    f.saturate + ') grayscale(' + f.grayscale + ') sepia(' + f.sepia +
    ') hue-rotate(' + f.hueRotate + 'deg)';
}

function drawFrame() {
  if (!videoReady) return;
  ctx.filter = buildFilterString();
  if (videoEl.readyState >= 2) {
    // Vẽ video vừa khung (cover, cắt phần thừa) + xoay/lật.
    const rot = ((rotation % 4) + 4) % 4;
    const effW = (rot % 2 === 1) ? videoHeight : videoWidth;
    const effH = (rot % 2 === 1) ? videoWidth : videoHeight;
    const scale = Math.max(canvas.width / effW, canvas.height / effH);
    const dw = videoWidth * scale, dh = videoHeight * scale;
    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    if (rot) ctx.rotate(rot * Math.PI / 2);
    if (flipH) ctx.scale(-1, 1);
    ctx.drawImage(videoEl, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  } else {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.filter = 'none';
  drawTexts();
}

function roundRectPath(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawTexts() {
  const now = timelineTime;
  for (const t of texts) {
    if (now < t.start || now > t.end) continue;
    // Hiệu ứng xuất hiện trong 0,5 giây đầu.
    const age = now - t.start;
    let alpha = 1, dy = 0;
    if (t.anim === 'fade' && age < 0.5) alpha = age / 0.5;
    if (t.anim === 'slide' && age < 0.5) {
      alpha = age / 0.5;
      dy = (1 - age / 0.5) * 40;
    }
    const pad = Math.round(t.size * 0.35);
    const maxW = canvas.width - pad * 2;
    let fs = t.size;
    ctx.font = '600 ' + fs + 'px system-ui, -apple-system, sans-serif';
    let textW = ctx.measureText(t.text).width;
    while (textW > maxW && fs > 12) {
      fs -= 2;
      ctx.font = '600 ' + fs + 'px system-ui, -apple-system, sans-serif';
      textW = ctx.measureText(t.text).width;
    }
    const boxW = Math.min(textW + pad * 2, canvas.width);
    const boxH = fs + pad * 1.4;
    ctx.textBaseline = 'middle';
    let x, bx;
    if (t.align === 'left') {
      ctx.textAlign = 'left';
      x = pad;
      bx = 0;
    } else if (t.align === 'right') {
      ctx.textAlign = 'right';
      x = canvas.width - pad;
      bx = canvas.width - boxW;
    } else {
      ctx.textAlign = 'center';
      x = canvas.width / 2;
      bx = (canvas.width - boxW) / 2;
    }
    let y;
    if (t.position === 'top') y = boxH / 2 + pad;
    else if (t.position === 'center') y = canvas.height / 2;
    else y = canvas.height - boxH / 2 - pad;
    y += dy;
    const by = y - boxH / 2;
    ctx.save();
    ctx.globalAlpha = alpha;
    roundRectPath(bx, by, boxW, boxH, Math.round(fs * 0.3));
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fill();
    ctx.fillStyle = t.color;
    ctx.fillText(t.text, x, y);
    ctx.restore();
  }
}

// ---------- Lịch sử Hoàn tác / Làm lại ----------
function snapshotState() {
  return {
    segments: JSON.parse(JSON.stringify(segments)),
    texts: JSON.parse(JSON.stringify(texts)),
    speed, ratio, rotation, flipH,
    filterState: { ...filterState },
  };
}

// Ghi lại trạng thái SAU mỗi lần sửa, để Hoàn tác quay về trạng thái trước đó.
function pushHistory() {
  if (!videoReady) return;
  history = history.slice(0, historyIdx + 1);
  history.push(snapshotState());
  if (history.length > 30) history.shift();
  historyIdx = history.length - 1;
  updateHistoryUI();
}

function applySnapshot(s) {
  segments = JSON.parse(JSON.stringify(s.segments));
  texts = JSON.parse(JSON.stringify(s.texts));
  speed = s.speed;
  ratio = s.ratio;
  rotation = s.rotation;
  flipH = s.flipH;
  filterState = { ...s.filterState };
  selectedSegment = Math.min(selectedSegment, Math.max(0, segments.length - 1));
  selectedTextId = null;
  videoEl.playbackRate = speed;
  applyRatio();
  renderTimeline();
  updateTrimUI();
  renderTextList();
  updateTextEditUI();
  updateFilterUI();
  updateSpeedUI();
  updateFrameUI();
  updateTimeLabel();
  drawFrame();
}

function undo() {
  if (historyIdx <= 0) return;
  historyIdx--;
  applySnapshot(history[historyIdx]);
  updateHistoryUI();
}

function redo() {
  if (historyIdx >= history.length - 1) return;
  historyIdx++;
  applySnapshot(history[historyIdx]);
  updateHistoryUI();
}

function updateHistoryUI() {
  undoBtn.disabled = historyIdx <= 0;
  redoBtn.disabled = historyIdx >= history.length - 1;
}

// ---------- Khung hình (tỉ lệ + xoay/lật) ----------
function applyRatio() {
  if (!videoWidth || !videoHeight) return;
  if (ratio === '9:16') { canvas.width = 720; canvas.height = 1280; }
  else if (ratio === '16:9') { canvas.width = 1280; canvas.height = 720; }
  else if (ratio === '1:1') { canvas.width = 720; canvas.height = 720; }
  else {
    const scale = Math.min(1, 1280 / Math.max(1, videoWidth));
    canvas.width = Math.max(2, Math.round(videoWidth * scale));
    canvas.height = Math.max(2, Math.round(videoHeight * scale));
  }
  resLabel.textContent = canvas.width + '×' + canvas.height;
  if (videoReady) drawFrame();
}

function setRatio(r) {
  ratio = r;
  applyRatio();
  updateFrameUI();
  pushHistory();
}

function rotateVideo() {
  rotation = (rotation + 1) % 4;
  drawFrame();
  updateFrameUI();
  pushHistory();
}

function flipVideo() {
  flipH = !flipH;
  drawFrame();
  updateFrameUI();
  pushHistory();
}

function updateFrameUI() {
  ratioBtns.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', b.dataset.ratio === ratio));
  rotateBtn.textContent = 'Xoay 90°' + (rotation ? ' (' + (rotation * 90) + '°)' : '');
  flipBtn.textContent = 'Lật ngang: ' + (flipH ? 'Bật' : 'Tắt');
  frameInfo.textContent = 'Khung hình: ' + canvas.width + '×' + canvas.height
    + (rotation ? ' · xoay ' + (rotation * 90) + '°' : '')
    + (flipH ? ' · đã lật ngang' : '');
}

undoBtn.addEventListener('click', undo);
redoBtn.addEventListener('click', redo);
ratioBtns.querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => setRatio(b.dataset.ratio));
});
rotateBtn.addEventListener('click', rotateVideo);
flipBtn.addEventListener('click', flipVideo);

// ---------- Dòng thời gian (giao diện) ----------
function renderTimeline() {
  if (!videoReady) return;
  const total = totalDuration();
  rulerEl.innerHTML = '';
  if (total > 0) {
    const step = total > 60 ? 5 : (total > 20 ? 2 : 1);
    for (let s = 0; s <= total; s += step) {
      const lab = document.createElement('span');
      lab.className = 'tick';
      lab.textContent = fmt(s);
      if (s === 0) {
        lab.style.left = '0%';
        lab.style.transform = 'none';
      } else if (s >= total) {
        lab.style.left = '100%';
        lab.style.transform = 'translateX(-100%)';
      } else {
        lab.style.left = (s / total * 100) + '%';
      }
      rulerEl.appendChild(lab);
    }
  }
  segmentsRow.innerHTML = '';
  segments.forEach((seg, i) => {
    const len = segLen(seg);
    const div = document.createElement('div');
    div.className = 'segment' + (i === selectedSegment ? ' selected' : '');
    div.style.left = (segTimelineStart(i) / total * 100) + '%';
    div.style.width = (len / total * 100) + '%';
    div.style.background = PALETTE[i % PALETTE.length];
    div.textContent = fmt(len);
    div.dataset.index = i;
    segmentsRow.appendChild(div);
  });
  updatePlayhead();
}

// Chạm / kéo trên dòng thời gian để tua
let scrubbing = false;
function timelineSeekFromEvent(e) {
  const rect = timelineEl.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  const t = Math.max(0, Math.min(1, x)) * totalDuration();
  seekToTimeline(t);
}
timelineEl.addEventListener('pointerdown', (e) => {
  if (!videoReady) return;
  scrubbing = true;
  timelineEl.setPointerCapture(e.pointerId);
  timelineSeekFromEvent(e);
});
timelineEl.addEventListener('pointermove', (e) => {
  if (scrubbing && videoReady) timelineSeekFromEvent(e);
});
timelineEl.addEventListener('pointerup', () => { scrubbing = false; });
timelineEl.addEventListener('pointercancel', () => { scrubbing = false; });

// ---------- Nhập video ----------
function onVideoFile(file) {
  if (!file) return;
  if (!file.type || file.type.indexOf('video/') !== 0) {
    toast('Hãy chọn một file video.');
    return;
  }
  const url = URL.createObjectURL(file);
  if (videoObjectURL) URL.revokeObjectURL(videoObjectURL);
  videoObjectURL = url;
  pausePlayback();
  pauseMusic();
  videoFileName = file.name;
  videoEl.src = url;
  videoEl.load();
  videoEl.onloadedmetadata = () => {
    videoDuration = videoEl.duration;
    if (!isFinite(videoDuration) || videoDuration <= 0) {
      toast('Không đọc được thời lượng video này.');
      return;
    }
    videoWidth = videoEl.videoWidth;
    videoHeight = videoEl.videoHeight;
    ratio = 'original';
    rotation = 0;
    flipH = false;
    segments = [{ srcStart: 0, srcEnd: videoDuration }];
    selectedSegment = 0;
    curSegIdx = 0;
    texts = [];
    selectedTextId = null;
    timelineTime = 0;
    videoEl.currentTime = 0;
    videoEl.playbackRate = speed;
    videoReady = true;
    applyRatio();
    updateFrameUI();
    history = [];
    historyIdx = -1;
    pushHistory();
    showEditor();
    renderTimeline();
    updateTrimUI();
    renderTextList();
    updateTextEditUI();
    updateImportUI();
    updateTimeLabel();
    updatePlayBtn();
    toast('Đã nhập video: ' + file.name);
  };
  videoEl.onerror = () => toast('Không mở được file video này.');
}

function showEditor() {
  emptyState.classList.add('hidden');
  canvas.classList.remove('hidden');
  playBtn.classList.remove('hidden');
  timelineWrap.classList.remove('hidden');
}

function showEmpty() {
  emptyState.classList.remove('hidden');
  canvas.classList.add('hidden');
  playBtn.classList.add('hidden');
  timelineWrap.classList.add('hidden');
  closePanels();
  timeLabel.textContent = '0:00 / 0:00';
  resLabel.textContent = '';
}

function clearVideo() {
  pausePlayback();
  pauseMusic();
  videoEl.removeAttribute('src');
  videoEl.load();
  segments = [];
  texts = [];
  selectedTextId = null;
  videoReady = false;
  timelineTime = 0;
  curSegIdx = 0;
  selectedSegment = 0;
  history = [];
  historyIdx = -1;
  updateHistoryUI();
  showEmpty();
}

function updateImportUI() {
  if (videoReady) {
    $('videoInfo').textContent = 'Video: ' + videoFileName + ' • ' + fmt(videoDuration) +
      ' • ' + videoWidth + '×' + videoHeight;
  } else {
    $('videoInfo').textContent = 'Chưa có video nào.';
  }
}

videoInput.addEventListener('change', () => {
  onVideoFile(videoInput.files[0]);
  videoInput.value = '';
});
$('importBtn').addEventListener('click', () => videoInput.click());
$('importBtn2').addEventListener('click', () => videoInput.click());
playBtn.addEventListener('click', togglePlay);
canvas.addEventListener('click', () => { if (videoReady) togglePlay(); });

// ---------- Cắt (trim / tách / xóa) ----------
const trimStart = $('trimStart');
const trimEnd = $('trimEnd');
const trimStartVal = $('trimStartVal');
const trimEndVal = $('trimEndVal');
const segInfoText = $('segInfoText');

function updateTrimUI() {
  if (!videoReady || !segments[selectedSegment]) {
    segInfoText.textContent = 'Chưa chọn đoạn nào.';
    return;
  }
  const seg = segments[selectedSegment];
  trimStart.max = videoDuration;
  trimEnd.max = videoDuration;
  trimStart.value = seg.srcStart;
  trimEnd.value = seg.srcEnd;
  trimStartVal.textContent = fmt1(seg.srcStart);
  trimEndVal.textContent = fmt1(seg.srcEnd);
  segInfoText.textContent = 'Đoạn ' + (selectedSegment + 1) + '/' + segments.length + ': ' +
    fmt1(seg.srcStart) + ' – ' + fmt1(seg.srcEnd) +
    ' (dài ' + fmt1(seg.srcEnd - seg.srcStart) + ')';
}

trimStart.addEventListener('input', () => {
  const seg = segments[selectedSegment];
  if (!seg) return;
  let v = parseFloat(trimStart.value);
  v = Math.max(0, Math.min(v, seg.srcEnd - 0.1));
  seg.srcStart = v;
  trimStart.value = v;
  trimStartVal.textContent = fmt1(v);
  renderTimeline();
  updateTrimUI();
});

trimEnd.addEventListener('input', () => {
  const seg = segments[selectedSegment];
  if (!seg) return;
  let v = parseFloat(trimEnd.value);
  v = Math.max(seg.srcStart + 0.1, Math.min(v, videoDuration));
  seg.srcEnd = v;
  trimEnd.value = v;
  trimEndVal.textContent = fmt1(v);
  renderTimeline();
  updateTrimUI();
});

// Ghi lịch sử khi thả thanh trượt (không ghi từng lần kéo).
trimStart.addEventListener('change', pushHistory);
trimEnd.addEventListener('change', pushHistory);

$('splitBtn').addEventListener('click', () => {
  if (!videoReady) return;
  const t = timelineTime;
  const total = totalDuration();
  if (t <= 0 || t >= total) {
    toast('Hãy đặt đầu phát vào giữa một đoạn để tách.');
    return;
  }
  let acc = 0, idx = -1, local = 0;
  for (let i = 0; i < segments.length; i++) {
    const len = segLen(segments[i]);
    if (t > acc && t < acc + len) { idx = i; local = t - acc; break; }
    acc += len;
  }
  if (idx === -1) {
    toast('Hãy đặt đầu phát vào giữa một đoạn để tách.');
    return;
  }
  const seg = segments[idx];
  const cutSource = seg.srcStart + local * speed;
  segments.splice(idx, 1,
    { srcStart: seg.srcStart, srcEnd: cutSource },
    { srcStart: cutSource, srcEnd: seg.srcEnd });
  selectedSegment = idx + 1;
  seekToTimeline(t);
  renderTimeline();
  updateTrimUI();
  pushHistory();
  toast('Đã tách thành 2 đoạn');
});

$('dupSegBtn').addEventListener('click', () => {
  if (!videoReady || !segments[selectedSegment]) return;
  const seg = segments[selectedSegment];
  segments.splice(selectedSegment + 1, 0, { srcStart: seg.srcStart, srcEnd: seg.srcEnd });
  selectedSegment = selectedSegment + 1;
  renderTimeline();
  updateTrimUI();
  pushHistory();
  toast('Đã nhân đôi đoạn');
});

$('deleteSegBtn').addEventListener('click', () => {
  if (!videoReady) return;
  if (segments.length === 1) {
    clearVideo();
    toast('Đã xóa video. Hãy nhập video mới.');
    return;
  }
  segments.splice(selectedSegment, 1);
  if (selectedSegment >= segments.length) selectedSegment = segments.length - 1;
  curSegIdx = Math.min(curSegIdx, segments.length - 1);
  if (timelineTime > totalDuration()) seekToTimeline(totalDuration());
  renderTimeline();
  updateTrimUI();
  pushHistory();
  toast('Đã xóa đoạn');
});

// ---------- Chữ trên video ----------
const newTextInput = $('newTextInput');
const textList = $('textList');
const textEdit = $('textEdit');
const editTextInput = $('editTextInput');
const posBtns = $('posBtns');
const alignBtns = $('alignBtns');
const textSize = $('textSize');
const textSizeVal = $('textSizeVal');
const colorSwatches = $('colorSwatches');
const textStart = $('textStart');
const textEnd = $('textEnd');
const animBtns = $('animBtns');
const stickerBtns = $('stickerBtns');

TEXT_COLORS.forEach((c) => {
  const b = document.createElement('button');
  b.dataset.color = c;
  b.style.background = c;
  b.setAttribute('aria-label', 'Màu ' + c);
  b.addEventListener('click', () => {
    const t = texts.find((x) => x.id === selectedTextId);
    if (!t) return;
    t.color = c;
    updateTextEditUI();
    pushHistory();
  });
  colorSwatches.appendChild(b);
});

function addText() {
  if (!videoReady) { toast('Hãy nhập video trước'); return; }
  const val = newTextInput.value.trim();
  if (!val) { toast('Hãy nhập nội dung chữ'); return; }
  const total = totalDuration();
  const start = Math.min(timelineTime, total);
  const end = Math.min(start + 3, total);
  const t = {
    id: textIdCounter++, text: val, start: start, end: end,
    position: 'bottom', align: 'center', size: 32, color: '#FFFFFF', anim: 'none'
  };
  texts.push(t);
  selectedTextId = t.id;
  newTextInput.value = '';
  renderTextList();
  updateTextEditUI();
  pushHistory();
  toast('Đã thêm chữ');
}

function addSticker(emoji) {
  if (!videoReady) { toast('Hãy nhập video trước'); return; }
  const total = totalDuration();
  const start = Math.min(timelineTime, total);
  const end = Math.min(start + 3, total);
  const t = {
    id: textIdCounter++, text: emoji, start: start, end: end,
    position: 'center', align: 'center', size: 64, color: '#FFFFFF', anim: 'none'
  };
  texts.push(t);
  selectedTextId = t.id;
  renderTextList();
  updateTextEditUI();
  pushHistory();
  toast('Đã thêm nhãn dán');
}

function selectText(id) {
  selectedTextId = id;
  renderTextList();
  updateTextEditUI();
}

function deleteText(id) {
  texts = texts.filter((t) => t.id !== id);
  if (selectedTextId === id) selectedTextId = null;
  renderTextList();
  updateTextEditUI();
  pushHistory();
}

function renderTextList() {
  textList.innerHTML = '';
  if (texts.length === 0) {
    textList.innerHTML = '<p class="hint">Chưa có chữ nào. Thêm chữ ở trên nhé.</p>';
    return;
  }
  texts.forEach((t) => {
    const div = document.createElement('div');
    div.className = 'text-item' + (t.id === selectedTextId ? ' selected' : '');
    const span = document.createElement('span');
    span.className = 'ti-text';
    span.textContent = t.text;
    const time = document.createElement('span');
    time.className = 'ti-time';
    time.textContent = fmt(t.start) + ' – ' + fmt(t.end);
    const del = document.createElement('button');
    del.className = 'ti-del';
    del.textContent = '×';
    del.setAttribute('aria-label', 'Xóa chữ');
    del.addEventListener('click', (e) => { e.stopPropagation(); deleteText(t.id); });
    div.appendChild(span);
    div.appendChild(time);
    div.appendChild(del);
    div.addEventListener('click', () => selectText(t.id));
    textList.appendChild(div);
  });
}

function updateTextEditUI() {
  const t = texts.find((x) => x.id === selectedTextId);
  textEdit.classList.toggle('hidden', !t);
  if (!t) return;
  editTextInput.value = t.text;
  textSize.value = t.size;
  textSizeVal.textContent = t.size;
  textStart.value = t.start.toFixed(1);
  textEnd.value = t.end.toFixed(1);
  posBtns.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', b.dataset.pos === t.position));
  alignBtns.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', b.dataset.align === t.align));
  colorSwatches.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', b.dataset.color === t.color));
  animBtns.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', b.dataset.anim === (t.anim || 'none')));
}

$('addTextBtn').addEventListener('click', addText);
newTextInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') addText(); });
editTextInput.addEventListener('input', () => {
  const t = texts.find((x) => x.id === selectedTextId);
  if (t) t.text = editTextInput.value;
});
editTextInput.addEventListener('change', pushHistory);
animBtns.querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => {
    const t = texts.find((x) => x.id === selectedTextId);
    if (!t) return;
    t.anim = b.dataset.anim;
    updateTextEditUI();
    pushHistory();
  });
});
stickerBtns.querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => addSticker(b.dataset.sticker));
});
posBtns.querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => {
    const t = texts.find((x) => x.id === selectedTextId);
    if (!t) return;
    t.position = b.dataset.pos;
    updateTextEditUI();
    pushHistory();
  });
});
alignBtns.querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => {
    const t = texts.find((x) => x.id === selectedTextId);
    if (!t) return;
    t.align = b.dataset.align;
    updateTextEditUI();
    pushHistory();
  });
});
textSize.addEventListener('input', () => {
  const t = texts.find((x) => x.id === selectedTextId);
  if (!t) return;
  t.size = parseInt(textSize.value, 10);
  textSizeVal.textContent = t.size;
});
textSize.addEventListener('change', pushHistory);
textStart.addEventListener('change', () => {
  const t = texts.find((x) => x.id === selectedTextId);
  if (!t) return;
  const total = totalDuration();
  t.start = Math.max(0, Math.min(parseFloat(textStart.value) || 0, t.end - 0.1, total));
  textStart.value = t.start.toFixed(1);
  renderTextList();
  pushHistory();
});
textEnd.addEventListener('change', () => {
  const t = texts.find((x) => x.id === selectedTextId);
  if (!t) return;
  const total = totalDuration();
  t.end = Math.max(t.start + 0.1, Math.min(parseFloat(textEnd.value) || 0, total));
  textEnd.value = t.end.toFixed(1);
  renderTextList();
  pushHistory();
});
$('deleteTextBtn').addEventListener('click', () => {
  if (selectedTextId !== null) deleteText(selectedTextId);
});

// ---------- Bộ lọc ----------
const PRESETS = {
  'Gốc': { brightness: 1, contrast: 1, saturate: 1, grayscale: 0, sepia: 0, hueRotate: 0 },
  'Sáng': { brightness: 1.3, contrast: 1.05, saturate: 1, grayscale: 0, sepia: 0, hueRotate: 0 },
  'Ấm': { brightness: 1.05, contrast: 1, saturate: 1.4, grayscale: 0, sepia: 0.35, hueRotate: 0 },
  'Lạnh': { brightness: 1.05, contrast: 1, saturate: 1.15, grayscale: 0, sepia: 0, hueRotate: -20 },
  'Đen trắng': { brightness: 1, contrast: 1, saturate: 1, grayscale: 1, sepia: 0, hueRotate: 0 },
  'Sống động': { brightness: 1, contrast: 1.15, saturate: 1.8, grayscale: 0, sepia: 0, hueRotate: 0 },
  'Cổ điển': { brightness: 1.05, contrast: 0.95, saturate: 1, grayscale: 0, sepia: 0.6, hueRotate: 0 }
};
const filterPresets = $('filterPresets');
Object.keys(PRESETS).forEach((name) => {
  const b = document.createElement('button');
  b.dataset.preset = name;
  b.textContent = name;
  b.addEventListener('click', () => applyPreset(name));
  filterPresets.appendChild(b);
});

function applyPreset(name) {
  activePreset = name;
  Object.assign(filterState, PRESETS[name]);
  updateFilterUI();
  pushHistory();
}

function updateFilterUI() {
  $('brightSlider').value = filterState.brightness;
  $('contrastSlider').value = filterState.contrast;
  $('satSlider').value = filterState.saturate;
  $('brightVal').textContent = filterState.brightness.toFixed(2);
  $('contrastVal').textContent = filterState.contrast.toFixed(2);
  $('satVal').textContent = filterState.saturate.toFixed(2);
  filterPresets.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', b.dataset.preset === activePreset));
}

$('brightSlider').addEventListener('input', (e) => {
  filterState.brightness = parseFloat(e.target.value);
  activePreset = '';
  updateFilterUI();
});
$('contrastSlider').addEventListener('input', (e) => {
  filterState.contrast = parseFloat(e.target.value);
  activePreset = '';
  updateFilterUI();
});
$('satSlider').addEventListener('input', (e) => {
  filterState.saturate = parseFloat(e.target.value);
  activePreset = '';
  updateFilterUI();
});
$('brightSlider').addEventListener('change', pushHistory);
$('contrastSlider').addEventListener('change', pushHistory);
$('satSlider').addEventListener('change', pushHistory);

// ---------- Tốc độ ----------
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const speedBtns = $('speedBtns');
SPEEDS.forEach((s) => {
  const b = document.createElement('button');
  b.dataset.speed = s;
  b.textContent = s + 'x';
  b.addEventListener('click', () => setSpeed(s));
  speedBtns.appendChild(b);
});

function setSpeed(s) {
  speed = s;
  videoEl.playbackRate = s;
  if (videoReady) seekToTimeline(timelineTime);
  updateSpeedUI();
  pushHistory();
}

function updateSpeedUI() {
  speedBtns.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', parseFloat(b.dataset.speed) === speed));
}

// ---------- Âm thanh ----------
const volSlider = $('volSlider');
const volVal = $('volVal');
const muteBtn = $('muteBtn');
const musicVolSlider = $('musicVolSlider');
const musicVolVal = $('musicVolVal');
const musicLoopBtn = $('musicLoopBtn');
const musicName = $('musicName');

function updateAudioUI() {
  volSlider.value = volume;
  volVal.textContent = Math.round(volume * 100) + '%';
  muteBtn.textContent = muted ? 'Bật tiếng gốc' : 'Tắt tiếng gốc';
  musicName.textContent = music ? ('Nhạc: ' + music.name) : 'Chưa có nhạc nền.';
  musicVolSlider.value = music ? music.volume : 0.8;
  musicVolVal.textContent = Math.round((music ? music.volume : 0.8) * 100) + '%';
  musicLoopBtn.textContent = 'Lặp lại: ' + ((music && music.loop) ? 'Bật' : 'Tắt');
  updateMusicSpeedUI();
  updateMusicTrimUI();
}

// Tốc độ nhạc (tua nhanh/chậm giọng đọc, nhạc nền)
let musicSpeed = 1;
const musicSpeedBtns = $('musicSpeedBtns');
SPEEDS.forEach((s) => {
  const b = document.createElement('button');
  b.dataset.speed = s;
  b.textContent = s + 'x';
  b.addEventListener('click', () => setMusicSpeed(s));
  musicSpeedBtns.appendChild(b);
});

function setMusicSpeed(s) {
  // Đang phát thì ghi nhớ vị trí theo tốc độ cũ rồi phát tiếp với tốc độ mới.
  const wasPlaying = !!(music && music.playing);
  if (wasPlaying) pauseMusic();
  musicSpeed = s;
  if (wasPlaying) startMusic();
  updateMusicSpeedUI();
}

function updateMusicSpeedUI() {
  musicSpeedBtns.querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', parseFloat(b.dataset.speed) === musicSpeed));
}

// ---------- Cắt nhạc (trim start/end, kiểu CapCut) ----------
const trimMusicStart = $('trimMusicStart');
const trimMusicEnd = $('trimMusicEnd');
const trimMusicStartVal = $('trimMusicStartVal');
const trimMusicEndVal = $('trimMusicEndVal');
const trimMusicSplitBtn = $('trimMusicSplitBtn');
const trimMusicResetBtn = $('trimMusicResetBtn');
const musicTrim = $('musicTrim');

function updateMusicTrimUI() {
  const has = !!music;
  musicTrim.classList.toggle('hidden', !has);
  if (!has) return;
  const dur = music.buffer.duration;
  const t0 = music.trimStart || 0;
  const t1 = music.trimEnd || dur;
  trimMusicStart.max = dur;
  trimMusicEnd.max = dur;
  trimMusicStart.value = t0;
  trimMusicEnd.value = t1;
  trimMusicStartVal.textContent = fmt(t0);
  trimMusicEndVal.textContent = fmt(t1);
}

// Vị trí hiện tại trong file nhạc (tính cả khi đang phát).
function currentMusicPos() {
  if (!music) return 0;
  let pos = music.offset;
  if (music.playing && audioCtx) {
    pos = music.startOffset + (audioCtx.currentTime - music.startedAt) * musicSpeed;
    const t0 = music.trimStart || 0;
    const t1 = music.trimEnd || music.buffer.duration;
    if (music.loop && t1 > t0) pos = t0 + ((pos - t0) % (t1 - t0));
    else pos = Math.min(pos, t1);
  }
  return pos;
}

trimMusicStart.addEventListener('input', () => {
  if (!music) return;
  const dur = music.buffer.duration;
  let v = parseFloat(trimMusicStart.value);
  v = Math.max(0, Math.min(v, (music.trimEnd || dur) - 0.1));
  music.trimStart = v;
  trimMusicStart.value = v;
  trimMusicStartVal.textContent = fmt(v);
});
trimMusicEnd.addEventListener('input', () => {
  if (!music) return;
  const dur = music.buffer.duration;
  let v = parseFloat(trimMusicEnd.value);
  v = Math.max((music.trimStart || 0) + 0.1, Math.min(v, dur));
  music.trimEnd = v;
  trimMusicEnd.value = v;
  trimMusicEndVal.textContent = fmt(v);
});
// Áp dụng khoảng cắt khi thả thanh trượt.
trimMusicStart.addEventListener('change', restartMusicForTrim);
trimMusicEnd.addEventListener('change', restartMusicForTrim);
trimMusicSplitBtn.addEventListener('click', () => {
  if (!music) return;
  const pos = currentMusicPos();
  if (pos <= (music.trimStart || 0) + 0.1) {
    toast('Hãy phát một lúc rồi mới cắt tại đây.');
    return;
  }
  music.trimEnd = pos;
  music.offset = Math.min(music.offset, pos);
  updateMusicTrimUI();
  if (music.playing) { pauseMusic(); startMusic(); }
  toast('Đã cắt nhạc tại ' + fmt(pos));
});
trimMusicResetBtn.addEventListener('click', () => {
  if (!music) return;
  music.trimStart = 0;
  music.trimEnd = music.buffer.duration;
  music.offset = 0;
  updateMusicTrimUI();
  if (music.playing) { pauseMusic(); startMusic(); }
  toast('Đã đặt lại toàn bộ nhạc');
});

function restartMusicForTrim() {
  if (!music) return;
  if (music.playing) {
    pauseMusic();
    startMusic();
  }
  updateMusicTrimUI();
}

volSlider.addEventListener('input', () => {
  volume = parseFloat(volSlider.value);
  if (volume > 0) muted = false;
  applyVolume();
  updateAudioUI();
});
muteBtn.addEventListener('click', () => {
  muted = !muted;
  applyVolume();
  updateAudioUI();
});
$('musicBtn').addEventListener('click', () => musicInput.click());
musicInput.addEventListener('change', () => {
  onMusicFile(musicInput.files[0]);
  musicInput.value = '';
});
musicVolSlider.addEventListener('input', () => {
  const v = parseFloat(musicVolSlider.value);
  if (music) {
    music.volume = v;
    if (musicGain) musicGain.gain.value = v;
  }
  musicVolVal.textContent = Math.round(v * 100) + '%';
});
musicLoopBtn.addEventListener('click', () => {
  if (!music) { toast('Chưa có nhạc nền.'); return; }
  music.loop = !music.loop;
  if (music.source) music.source.loop = music.loop;
  updateAudioUI();
});
$('musicRemoveBtn').addEventListener('click', () => {
  pauseMusic();
  music = null;
  updateAudioUI();
  toast('Đã gỡ nhạc nền');
});

async function onMusicFile(file) {
  if (!file) return;
  if (!file.type || file.type.indexOf('audio/') !== 0) {
    toast('Hãy chọn một file nhạc.');
    return;
  }
  ensureAudio();
  if (!audioCtx) { toast('Trình duyệt này không hỗ trợ Web Audio.'); return; }
  try {
    const buf = await file.arrayBuffer();
    const audioBuf = await audioCtx.decodeAudioData(buf);
    setMusicTrack(file.name, audioBuf, true);
    toast('Đã thêm nhạc nền: ' + file.name);
  } catch (e) {
    toast('Không đọc được file nhạc này.');
  }
}

function setMusicTrack(name, buffer, loop) {
  pauseMusic();
  music = {
    name, buffer, volume: parseFloat(musicVolSlider.value) || 0.8,
    loop, source: null, offset: 0, startedAt: 0, startOffset: 0, playing: false,
    trimStart: 0, trimEnd: buffer.duration
  };
  updateAudioUI();
}

function startMusic() {
  if (!music || !audioCtx) return;
  stopMusicSource();
  const src = audioCtx.createBufferSource();
  src.buffer = music.buffer;
  src.loop = music.loop;
  src.playbackRate.value = musicSpeed;
  const t0 = music.trimStart || 0;
  const t1 = music.trimEnd || music.buffer.duration;
  if (music.loop) {
    src.loopStart = t0;
    src.loopEnd = t1;
  }
  // Vị trí phát, kẹp trong khoảng đã cắt; nếu đã qua cuối thì quay về đầu khoảng.
  let start = music.offset;
  if (start < t0 || start >= t1) start = t0;
  src.connect(musicGain);
  musicGain.gain.value = music.volume;
  if (music.loop) src.start(0, start);
  else src.start(0, start, Math.max(0.05, t1 - start));
  src.onended = () => {
    if (music && music.source === src && !music.loop) {
      music.playing = false;
      music.offset = t0;
      music.source = null;
    }
  };
  music.source = src;
  music.startedAt = audioCtx.currentTime;
  music.startOffset = start;
  music.playing = true;
}

function stopMusicSource() {
  if (music && music.source) {
    try { music.source.onended = null; } catch (e) {}
    try { music.source.stop(); } catch (e) {}
    try { music.source.disconnect(); } catch (e) {}
    music.source = null;
  }
}

// Tạm dừng nhạc nhưng nhớ vị trí để phát tiếp
function pauseMusic() {
  if (!music || !music.playing || !music.source || !audioCtx) return;
  // Thời gian trôi theo tốc độ phát (phát 2x thì 1 giây thật = 2 giây nhạc).
  const elapsed = (audioCtx.currentTime - music.startedAt) * musicSpeed;
  let pos = music.startOffset + elapsed;
  const t0 = music.trimStart || 0;
  const t1 = music.trimEnd || music.buffer.duration;
  if (music.loop && t1 > t0) {
    // Lặp trong khoảng đã cắt.
    pos = t0 + ((pos - t0) % (t1 - t0));
  } else {
    pos = Math.min(pos, t1);
  }
  music.offset = pos;
  music.playing = false;
  stopMusicSource();
}

// ---------- Thu âm lời thoại (voiceover) ----------
let voRecorder = null, voChunks = [], voStream = null, voTimerId = null, voStartAt = 0;
const voBtn = $('voBtn');
const voRecording = $('voRecording');
const voStatus = $('voStatus');
const voStopBtn = $('voStopBtn');

voBtn.addEventListener('click', startVoiceover);
voStopBtn.addEventListener('click', stopVoiceover);

async function startVoiceover() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
    toast('Trình duyệt này không hỗ trợ thu âm.');
    return;
  }
  try {
    voStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    toast('Cần cho phép dùng micro để thu âm.');
    return;
  }
  const { mime } = pickAudioMime();
  try {
    voRecorder = mime ? new MediaRecorder(voStream, { mimeType: mime }) : new MediaRecorder(voStream);
  } catch (e) {
    toast('Không khởi động được bộ thu âm.');
    voStream.getTracks().forEach((tr) => tr.stop());
    voStream = null;
    return;
  }
  voChunks = [];
  voRecorder.ondataavailable = (e) => { if (e.data && e.data.size) voChunks.push(e.data); };
  voRecorder.onstop = () => finishVoiceover();
  pausePlayback();
  pauseMusic();
  voRecorder.start(250);
  voStartAt = Date.now();
  voBtn.classList.add('hidden');
  voRecording.classList.remove('hidden');
  voStatus.innerHTML = '<span class="rec-dot"></span> Đang thu âm... 0:00';
  voTimerId = setInterval(() => {
    const s = Math.floor((Date.now() - voStartAt) / 1000);
    voStatus.innerHTML = '<span class="rec-dot"></span> Đang thu âm... ' + fmt(s);
  }, 500);
  toast('Đang thu âm, nói vào micro nhé');
}

function stopVoiceover() {
  if (!voRecorder) return;
  clearInterval(voTimerId);
  voTimerId = null;
  if (voRecorder.state !== 'inactive') { try { voRecorder.stop(); } catch (e) {} }
  if (voStream) { voStream.getTracks().forEach((tr) => tr.stop()); voStream = null; }
  voBtn.classList.remove('hidden');
  voRecording.classList.add('hidden');
}

async function finishVoiceover() {
  const mimeType = (voRecorder && voRecorder.mimeType) || 'audio/webm';
  const blob = new Blob(voChunks, { type: mimeType });
  voRecorder = null;
  if (!blob.size) { toast('Không thu được âm thanh nào.'); return; }
  ensureAudio();
  if (!audioCtx) { toast('Trình duyệt này không hỗ trợ Web Audio.'); return; }
  try {
    const buf = await blob.arrayBuffer();
    const audioBuf = await audioCtx.decodeAudioData(buf);
    setMusicTrack('Lời thoại thu âm', audioBuf, false);
    toast('Đã thu âm xong, đã đặt làm lời thoại');
  } catch (e) {
    toast('Không đọc được file thu âm này.');
  }
}

// ---------- Tách âm thanh từ video (kiểu CapCut) ----------
// Chọn định dạng ghi âm: ưu tiên MP4/AAC (iPhone), rồi WebM/Opus.
function pickAudioMime() {
  const cands = [
    ['audio/mp4', '.m4a'],
    ['audio/mp4;codecs="mp4a.40.2"', '.m4a'],
    ['audio/webm;codecs=opus', '.webm'],
    ['audio/webm', '.webm'],
  ];
  for (const [m, ext] of cands) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return { mime: m, ext };
  }
  return { mime: '', ext: '.webm' };
}

extractBtn.addEventListener('click', () => extractInput.click());
extractInput.addEventListener('change', () => {
  onExtractVideoFile(extractInput.files[0]);
  extractInput.value = '';
});
cancelExtractBtn.addEventListener('click', () => cancelExtraction(true));

async function onExtractVideoFile(file) {
  if (!file) return;
  if (!file.type || file.type.indexOf('video/') !== 0) {
    toast('Hãy chọn một file video.');
    return;
  }
  if (extracting) { toast('Đang tách âm thanh, hãy chờ xong hoặc bấm Hủy.'); return; }
  if (!window.MediaRecorder) {
    toast('Trình duyệt này không hỗ trợ tách âm thanh (thiếu MediaRecorder).');
    return;
  }
  ensureAudio();
  if (!audioCtx) { toast('Trình duyệt này không hỗ trợ Web Audio.'); return; }
  if (extractObjectURL) URL.revokeObjectURL(extractObjectURL);
  extractObjectURL = URL.createObjectURL(file);
  extractVideoEl.src = extractObjectURL;
  extractVideoEl.load();
  extractVideoEl.onloadedmetadata = () => {
    const dur = extractVideoEl.duration;
    if (!dur || !isFinite(dur) || dur <= 0) {
      toast('Không đọc được thời lượng video này.');
      return;
    }
    startExtraction(file.name, dur);
  };
  extractVideoEl.onerror = () => toast('Không mở được video này.');
}

function startExtraction(fileName, duration) {
  // Nối âm thanh của video cần tách vào một đích ghi riêng (không đụng
  // tới nhạc nền hay âm thanh gốc của video đang chỉnh sửa).
  if (!extractSource) {
    extractSource = audioCtx.createMediaElementSource(extractVideoEl);
    extractGain = audioCtx.createGain();
    extractDest = audioCtx.createMediaStreamDestination();
    extractSource.connect(extractGain);
    extractGain.connect(extractDest);
    extractGain.connect(audioCtx.destination);
  }
  extractGain.gain.value = 1;
  const { mime, ext } = pickAudioMime();
  const stream = extractDest.stream;
  let rec;
  try {
    rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  } catch (e) {
    toast('Không khởi động được bộ ghi âm.');
    return;
  }
  // Tạm dừng video đang chỉnh sửa để âm thanh không lẫn vào nhau.
  pausePlayback();
  pauseMusic();
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onstop = () => finishExtraction(chunks, mime, ext);
  extracting = { fileName, duration, recorder: rec, chunks, mime, ext, rafId: 0, done: false };
  extractProgress.classList.remove('hidden');
  extractDone.classList.add('hidden');
  extractBar.style.width = '0%';
  extractLabel.textContent = '0:00 / ' + fmt(duration);
  rec.start(250);
  const p = extractVideoEl.play();
  if (p && p.catch) p.catch(() => toast('Không phát được video này để tách âm thanh.'));
  const step = () => {
    if (!extracting || extracting.recorder !== rec) return;
    const cur = extractVideoEl.currentTime || 0;
    const pct = Math.min(100, (cur / duration) * 100);
    extractBar.style.width = pct + '%';
    extractLabel.textContent = fmt(cur) + ' / ' + fmt(duration);
    if (cur >= duration - 0.05) { stopExtractRecorder(); return; }
    extracting.rafId = requestAnimationFrame(step);
  };
  extracting.rafId = requestAnimationFrame(step);
}

function stopExtractRecorder() {
  if (!extracting) return;
  cancelAnimationFrame(extracting.rafId);
  try { extractVideoEl.pause(); } catch (e) {}
  if (extracting.recorder && extracting.recorder.state !== 'inactive') {
    extracting.recorder.stop();
  }
}

// Video chạy hết: dừng bộ ghi để lấy file.
extractVideoEl.addEventListener('ended', () => {
  if (extracting) stopExtractRecorder();
});

async function finishExtraction(chunks, mime, ext) {
  const cur = extracting;
  if (!cur) return;
  extracting = null;
  extractProgress.classList.add('hidden');
  const blob = new Blob(chunks, { type: mime || 'audio/webm' });
  if (!blob.size) {
    toast('Tách âm thanh thất bại, không thu được dữ liệu.');
    return;
  }
  const base = cur.fileName.replace(/\.[^.]+$/, '') || 'am-thanh';
  const dlURL = URL.createObjectURL(blob);
  extractDownloadLink.href = dlURL;
  extractDownloadLink.download = base + '-audio' + ext;
  extractDownloadLink.textContent = 'Tải file âm thanh xuống (' + base + '-audio' + ext + ')';
  extractDone.classList.remove('hidden');
  extractDoneText.textContent = 'Đã tách âm thanh từ "' + cur.fileName + '" (' + fmt(cur.duration) + '). Âm thanh này đã được đặt làm nhạc nền.';
  // Đặt âm thanh vừa tách làm nhạc nền để dùng ngay trong video đang sửa.
  try {
    const buf = await blob.arrayBuffer();
    const audioBuf = await audioCtx.decodeAudioData(buf);
    setMusicTrack(base + '-audio' + ext, audioBuf, true);
    toast('Đã tách âm thanh xong, đã đặt làm nhạc nền');
  } catch (e) {
    toast('Đã tách xong file âm thanh, nhưng trình duyệt không giải mã được để làm nhạc nền. Bạn vẫn tải file xuống được.');
  }
}

function cancelExtraction(showMsg) {
  if (!extracting) return;
  const rec = extracting.recorder;
  cancelAnimationFrame(extracting.rafId);
  extracting = null;
  try { extractVideoEl.pause(); } catch (e) {}
  if (rec) {
    rec.onstop = null;
    rec.ondataavailable = null;
    if (rec.state !== 'inactive') { try { rec.stop(); } catch (e) {} }
  }
  extractProgress.classList.add('hidden');
  if (showMsg) toast('Đã hủy tách âm thanh.');
}

// ---------- Xuất video ----------
function pickMime() {
  const cands = [
    'video/mp4;codecs="avc1.42E01E,mp4a.40.2"',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm'
  ];
  for (const m of cands) {
    try {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(m)) return m;
    } catch (e) {}
  }
  return '';
}

function startExport() {
  if (!videoReady || !segments.length || totalDuration() <= 0) {
    toast('Hãy nhập video trước');
    return;
  }
  if (isExporting) return;
  if (!window.MediaRecorder) {
    toast('Trình duyệt này không hỗ trợ xuất video (thiếu MediaRecorder).');
    return;
  }
  if (typeof canvas.captureStream !== 'function') {
    toast('Trình duyệt này không hỗ trợ ghi hình từ canvas.');
    return;
  }
  isExporting = true;
  // Chờ audio chạy hẳn rồi mới bắt đầu ghi (đảm bảo video phát được).
  ensureAudio().then((ok) => {
    if (!ok) {
      isExporting = false;
      toast('Trình duyệt này không hỗ trợ Web Audio.');
      return;
    }
    startExportAfterAudio();
  });
}

function startExportAfterAudio() {
  const mime = pickMime();
  if (!mime) {
    isExporting = false;
    toast('Không tìm thấy định dạng xuất được hỗ trợ trên trình duyệt này.');
    return;
  }
  exportCancelled = false;
  exportMime = mime;
  exportBeginDone = false;
  recChunks = [];
  exportProgress.classList.remove('hidden');
  exportDone.classList.add('hidden');
  exportModal.classList.remove('hidden');
  document.body.classList.add('exporting');
  exportBar.style.width = '0%';
  exportLabel.textContent = '0:00 / ' + fmt(totalDuration());
  pausePlayback();
  pauseMusic();
  if (music) music.offset = 0;
  seekToTimeline(0);
  curSegIdx = 0;
  const begin = () => {
    if (exportBeginDone || !isExporting) return;
    exportBeginDone = true;
    const vTrack = canvas.captureStream(30).getVideoTracks()[0];
    if (!vTrack) {
      toast('Không lấy được hình từ canvas.');
      cancelExport();
      return;
    }
    const tracks = [vTrack];
    if (mediaDest) {
      const a = mediaDest.stream.getAudioTracks();
      if (a.length) tracks.push(a[0]);
    }
    const stream = new MediaStream(tracks);
    try {
      recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5000000 });
    } catch (e) {
      toast('Không tạo được bộ ghi video: ' + e.message);
      isExporting = false;
      exportModal.classList.add('hidden');
      document.body.classList.remove('exporting');
      return;
    }
    recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
    recorder.onstop = onExportStop;
    videoEl.playbackRate = speed;
    recorder.start(250);
    const p = videoEl.play();
    if (p && p.catch) p.catch(() => {});
    playing = true;
    startMusic();
    updatePlayBtn();
  };
  if (videoEl.seeking) {
    const onSeeked = () => {
      videoEl.removeEventListener('seeked', onSeeked);
      begin();
    };
    videoEl.addEventListener('seeked', onSeeked);
    setTimeout(() => {
      if (isExporting && !exportBeginDone) {
        videoEl.removeEventListener('seeked', onSeeked);
        begin();
      }
    }, 2000);
  } else {
    begin();
  }
}

function finishExport() {
  if (!isExporting) return;
  pausePlayback();
  pauseMusic();
  if (recorder && recorder.state !== 'inactive') {
    recorder.stop();
  } else {
    isExporting = false;
    recorder = null;
    exportModal.classList.add('hidden');
    document.body.classList.remove('exporting');
  }
}

function cancelExport() {
  if (!isExporting) return;
  exportCancelled = true;
  pausePlayback();
  pauseMusic();
  if (recorder && recorder.state !== 'inactive') {
    recorder.stop();
  } else {
    isExporting = false;
    recorder = null;
    exportModal.classList.add('hidden');
    document.body.classList.remove('exporting');
    toast('Đã hủy xuất video.');
  }
}

function onExportStop() {
  const chunks = recChunks.slice();
  recChunks = [];
  const wasCancelled = exportCancelled;
  const mime = exportMime || 'video/webm';
  isExporting = false;
  recorder = null;
  document.body.classList.remove('exporting');
  if (wasCancelled) {
    exportModal.classList.add('hidden');
    toast('Đã hủy xuất video.');
    return;
  }
  const blob = new Blob(chunks, { type: mime });
  if (!blob.size) {
    // Ghi được file trống (video không phát được) -> báo lỗi, không nhận là xong.
    exportModal.classList.add('hidden');
    toast('Xuất video thất bại (file trống). Hãy phát thử video rồi xuất lại.');
    return;
  }
  const ext = mime.indexOf('mp4') !== -1 ? 'mp4' : 'webm';
  const now = new Date();
  const pad2 = (n) => String(n).padStart(2, '0');
  const fname = 'video-editor-' + now.getFullYear() + pad2(now.getMonth() + 1) +
    pad2(now.getDate()) + '-' + pad2(now.getHours()) + pad2(now.getMinutes()) + '.' + ext;
  const url = URL.createObjectURL(blob);
  downloadLink.href = url;
  downloadLink.download = fname;
  downloadLink.textContent = 'Tải video xuống (' + fname + ')';
  exportLabel.textContent = 'Xuất xong! (' + fmt(totalDuration()) + ')';
  exportBar.style.width = '100%';
  exportProgress.classList.add('hidden');
  exportDone.classList.remove('hidden');
  downloadLink.click();
  toast('Đã xuất xong video');
}

function updateExportUI() {
  const total = totalDuration();
  const pct = total > 0 ? Math.min(1, timelineTime / total) : 0;
  exportBar.style.width = (pct * 100).toFixed(1) + '%';
  exportLabel.textContent = fmt(timelineTime) + ' / ' + fmt(total) +
    ' (' + Math.round(pct * 100) + '%)';
}

exportBtn.addEventListener('click', startExport);
$('cancelExportBtn').addEventListener('click', cancelExport);
$('closeExportBtn').addEventListener('click', () => {
  exportModal.classList.add('hidden');
});
// Bấm ra ngoài thẻ (khi không còn đang xuất) thì đóng bảng xuất.
exportModal.addEventListener('click', (e) => {
  if (e.target === exportModal && !isExporting) {
    exportModal.classList.add('hidden');
  }
});

// ---------- Chuyển bảng công cụ ----------
function openTool(name) {
  if (isExporting) return;
  if (activeTool === name) { closePanels(); return; }
  if (name !== 'import' && !videoReady) {
    toast('Hãy nhập video trước');
    return;
  }
  activeTool = name;
  toolbar.querySelectorAll('.tool').forEach((b) =>
    b.classList.toggle('active', b.dataset.tool === name));
  panelWrap.classList.remove('hidden');
  document.querySelectorAll('.panel').forEach((p) => p.classList.add('hidden'));
  $('panel-' + name).classList.remove('hidden');
  if (name === 'trim') updateTrimUI();
  if (name === 'text') { renderTextList(); updateTextEditUI(); }
  if (name === 'filter') updateFilterUI();
  if (name === 'speed') updateSpeedUI();
  if (name === 'audio') updateAudioUI();
  if (name === 'import') updateImportUI();
}

function closePanels() {
  activeTool = null;
  toolbar.querySelectorAll('.tool').forEach((b) => b.classList.remove('active'));
  panelWrap.classList.add('hidden');
  document.querySelectorAll('.panel').forEach((p) => p.classList.add('hidden'));
}

toolbar.querySelectorAll('.tool').forEach((b) => {
  b.addEventListener('click', () => openTool(b.dataset.tool));
});

// ---------- Nhận giọng đọc từ app Voice Clone (qua ?audio=<link>) ----------
// App Voice Clone gửi mp3 lên kho chung rồi mở Video Editor kèm link ký;
// bên này tải file về và đặt làm nhạc nền để lồng tiếng cho video.
async function importAudioFromURL(url) {
  try {
    toast('Đang tải giọng đọc...');
    const res = await fetch(url);
    if (!res.ok) throw new Error('fetch ' + res.status);
    const buf = await res.arrayBuffer();
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { toast('Trình duyệt này không hỗ trợ Web Audio.'); return; }
    // Giải mã bằng context riêng, KHÔNG nối videoEl vào Web Audio lúc này:
    // nối video vào context đang tạm dừng sẽ khiến Safari chặn tải dữ liệu
    // video nên màn hình đen.
    const decCtx = new AC();
    let audioBuf;
    try {
      audioBuf = await decCtx.decodeAudioData(buf);
    } finally {
      try { decCtx.close(); } catch (e) {}
    }
    setMusicTrack('Giọng đọc từ Voice Clone', audioBuf, true);
    toast('Đã nhận giọng đọc, đã đặt làm nhạc nền');
  } catch (e) {
    toast('Không tải được file âm thanh (link có thể đã hết hạn 24 giờ). Bạn tải mp3 xuống rồi chọn làm nhạc nền nhé.');
  }
}

// Mở app bằng link ?audio=... thì tự nhập file âm thanh đó làm nhạc nền.
(function () {
  const params = new URLSearchParams(location.search);
  const audioURL = params.get('audio');
  if (!audioURL) return;
  // Xoá tham số khỏi thanh địa chỉ để tải lại trang không nhập lại.
  history.replaceState(null, '', location.pathname);
  importAudioFromURL(audioURL);
})();

// ---------- Lấy âm thanh từ Voice Clone (chiều ngược lại) ----------
// Bên app Voice Clone: tạo giọng đọc rồi bấm "Lưu vào kho chung".
// Bên app này: bấm nút dưới đây, chọn 1 file trong danh sách để lấy về làm nhạc nền.
const CLONE_API = 'https://web-production-db13336f.up.railway.app';
const fetchCloneAudioBtn = $('fetchCloneAudioBtn');
const cloneAudioList = $('cloneAudioList');

function cloneAudioLabel(name) {
  // Tên file dạng "em-anh-chi-ba-con-a1b2c3d4.mp3" -> "em anh chi ba con"
  let s = (name || '').replace(/\.mp3$/i, '').replace(/-[0-9a-f]{8}$/i, '');
  return (s.replace(/-/g, ' ').trim() || 'Giọng đọc');
}

function cloneAudioDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getDate()) + '/' + p(d.getMonth() + 1) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

async function fetchCloneAudioList() {
  cloneAudioList.innerHTML = '<p class="hint">Đang tải danh sách...</p>';
  try {
    const res = await fetch(CLONE_API + '/api/tts-exports');
    if (!res.ok) throw new Error('fetch ' + res.status);
    const data = await res.json();
    const items = data.items || [];
    if (!items.length) {
      cloneAudioList.innerHTML = '<p class="hint">Chưa có âm thanh nào. Hãy tạo giọng đọc bên app Voice Clone rồi bấm "Lưu vào kho chung".</p>';
      return;
    }
    cloneAudioList.innerHTML = '';
    items.forEach((it) => {
      const b = document.createElement('button');
      b.className = 'btn clone-audio-item';
      b.textContent = cloneAudioLabel(it.name) + ' • ' + cloneAudioDate(it.created_at);
      b.addEventListener('click', async () => {
        toast('Đang tải âm thanh...');
        await importAudioFromURL(it.url);
      });
      cloneAudioList.appendChild(b);
    });
  } catch (e) {
    cloneAudioList.innerHTML = '<p class="hint">Không tải được danh sách. Kiểm tra mạng rồi bấm lại.</p>';
  }
}
fetchCloneAudioBtn.addEventListener('click', fetchCloneAudioList);

// ---------- Khởi động ----------
updateFilterUI();
updateSpeedUI();
updateAudioUI();
updateFrameUI();
updateHistoryUI();
renderTextList();
requestAnimationFrame(tick);

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
