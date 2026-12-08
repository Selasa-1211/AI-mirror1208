import {
  FaceLandmarker,
  FilesetResolver,
  ImageSegmenter
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/+esm";

// =====================================
// HTML 元素
// =====================================

const mirror = document.getElementById("mirror");
const video = document.getElementById("video");

const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");

const personCanvas = document.getElementById("personCanvas");
const personCtx = personCanvas.getContext("2d");

const timeElement = document.getElementById("time");
const dateElement = document.getElementById("date");

const cameraButton = document.getElementById("cameraButton");
const cameraSlash = document.getElementById("cameraSlash");
const cameraLight = document.getElementById("cameraLight");

const trackingList = document.getElementById("trackingList");
const guideFrame = document.getElementById("guideFrame");
const countdown = document.getElementById("countdown");
const flash = document.getElementById("flash");
const statusMessage = document.getElementById("statusMessage");

const voiceArea = document.getElementById("voiceArea");
const voiceButton = document.getElementById("voiceButton");

const previewButton = document.getElementById("previewButton");
const demoButton = document.getElementById("demoButton");
const fullscreenButton = document.getElementById("fullscreenButton");

// =====================================
// 系統設定
// =====================================

let faceLandmarker = null;
let imageSegmenter = null;

let cameraStream = null;

let animationId = null;
let lastVideoTime = -1;
let lastSegmentTime = -Infinity;

let currentState = "standby";

let alignedStart = null;
let lastFaceTime = 0;

let currentLandmarks = null;
let photoData = null;

let starting = false;
let sessionId = 0;

// true：黑色背景去背模式
// false：原始攝影機場景

let previewEnabled = true;

let demoEnabled = false;

let annotations = [];
let hasSegmentFrame = false;

// 三秒倒數

const CAPTURE_DURATION = 3000;

// 十秒未偵測到臉部

const ABSENCE_DURATION = 10000;

// 影像分割更新間隔

const SEGMENT_INTERVAL = 100;

// 脖子保留範圍

const NECK_LENGTH = 0.65;
const NECK_WIDTH = 0.55;

// =====================================
// 暫存 Canvas
// =====================================

const segmentCanvas = document.createElement("canvas");
const segmentCtx = segmentCanvas.getContext("2d");

const maskCanvas = document.createElement("canvas");
const maskCtx = maskCanvas.getContext("2d");

// =====================================
// 時間與日期
// =====================================

function updateClock() {

  const now = new Date();

  const hours = String(
    now.getHours()
  ).padStart(2, "0");

  const minutes = String(
    now.getMinutes()
  ).padStart(2, "0");

  timeElement.textContent =
    `${hours} : ${minutes}`;

  const day = now.getDate();

  const month = now.toLocaleString(
    "en-US",
    { month: "short" }
  );

  const weekday = now.toLocaleString(
    "en-US",
    { weekday: "short" }
  );

  dateElement.textContent =
    `${day} ${month}, ${weekday}`;
}

updateClock();

setInterval(updateClock, 1000);

// =====================================
// 去背與原始場景顯示切換
// =====================================

function updatePreviewMode() {

  const showOriginal =
    Boolean(cameraStream) && !previewEnabled;

  // 顯示或隱藏原始攝影機影像

  video.style.opacity =
    showOriginal ? "1" : "0";

  // 與去背 Canvas 使用相同的影像比例

  video.style.objectFit = "contain";

  video.style.objectPosition = "center";

  // 左右鏡像

  video.style.transform = "scaleX(-1)";

  // 控制去背 Canvas

  personCanvas.style.visibility =
    previewEnabled ? "visible" : "hidden";

  // 更新按鈕文字

  previewButton.textContent =
    previewEnabled
      ? "隱藏去背影像"
      : "開啟去背影像";

  previewButton.classList.toggle(
    "active",
    !previewEnabled
  );

  previewButton.setAttribute(
    "aria-pressed",
    String(!previewEnabled)
  );
}

// =====================================
// 初始化雙模型
// =====================================

async function initializeMediaPipe() {

  if (faceLandmarker && imageSegmenter) {
    return;
  }

  const vision =
    await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.32/wasm"
    );

  // Face Landmarker

  if (!faceLandmarker) {

    statusMessage.textContent =
      "正在載入臉部定位模型...";

    faceLandmarker =
      await FaceLandmarker.createFromOptions(
        vision,
        {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",

            delegate: "CPU"
          },

          runningMode: "VIDEO",

          numFaces: 1
        }
      );

    console.log("Face Landmarker 載入成功");
  }

  // Image Segmenter

  if (!imageSegmenter) {

    statusMessage.textContent =
      "正在載入即時去背模型...";

    imageSegmenter =
      await ImageSegmenter.createFromOptions(
        vision,
        {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite",

            delegate: "GPU"
          },

          runningMode: "VIDEO",

          outputCategoryMask: true,

          outputConfidenceMasks: false
        }
      );

    console.log("Image Segmenter 載入成功");
  }
}

// =====================================
// 介面狀態切換
// =====================================

function setState(state) {

  currentState = state;

  trackingList.hidden = true;
  guideFrame.hidden = true;
  countdown.hidden = true;
  voiceArea.hidden = true;
  statusMessage.hidden = true;

  guideFrame.classList.remove(
    "ready",
    "not-ready",
    "fade"
  );

  if (state === "standby") {

    trackingList.hidden = false;
    voiceArea.hidden = false;

    cameraSlash.style.display = "";
    cameraLight.style.display = "none";

    clearCanvas();
  }

  if (state === "scanning") {

    guideFrame.hidden = false;
    statusMessage.hidden = false;

    guideFrame.classList.add("not-ready");

    statusMessage.textContent =
      "請將臉部對準橢圓形邊框三秒";

    cameraSlash.style.display = "none";
    cameraLight.style.display = "block";
  }

  if (state === "analyzing") {

    guideFrame.hidden = false;
    statusMessage.hidden = false;

    statusMessage.textContent =
      "正在準備影像分析...";

    requestAnimationFrame(() => {

      if (currentState === "analyzing") {

        guideFrame.classList.add("fade");
      }
    });
  }

  if (state === "result") {

    statusMessage.hidden = false;

    statusMessage.textContent =
      "拍攝完成";
  }
}

// =====================================
// 清除 Canvas
// =====================================

function clearCanvas() {

  ctx.clearRect(
    0,
    0,
    canvas.width,
    canvas.height
  );

  personCtx.clearRect(
    0,
    0,
    personCanvas.width,
    personCanvas.height
  );
}

// =====================================
// 開啟攝影機
// =====================================

async function startCamera() {

  if (cameraStream || starting) return;

  starting = true;

  cameraButton.disabled = true;

  const activeSession = ++sessionId;

  voiceArea.hidden = true;

  statusMessage.hidden = false;

  statusMessage.textContent =
    "正在初始化系統...";

  try {

    await initializeMediaPipe();

    if (activeSession !== sessionId) return;

    if (!navigator.mediaDevices?.getUserMedia) {

      throw new Error(
        "請使用 localhost 或 HTTPS 開啟網站"
      );
    }

    const stream =
      await navigator.mediaDevices.getUserMedia({

        video: {

          facingMode: "user",

          width: {
            ideal: 640
          },

          height: {
            ideal: 480
          }
        },

        audio: false
      });

    if (activeSession !== sessionId) {

      stream.getTracks().forEach(
        track => track.stop()
      );

      return;
    }

    cameraStream = stream;

    video.srcObject = cameraStream;

    await video.play();

    if (activeSession !== sessionId) return;

    resizeCanvas();

    lastVideoTime = -1;
    lastSegmentTime = -Infinity;

    lastFaceTime = performance.now();

    alignedStart = null;

    currentLandmarks = null;

    photoData = null;

    annotations = [];

    hasSegmentFrame = false;

    // 根據目前模式顯示攝影機

    updatePreviewMode();

    setState("scanning");

    detectFace();

  } catch (error) {

    console.error(error);

    stopCamera();

    voiceArea.hidden = true;

    statusMessage.hidden = false;

    statusMessage.textContent =
      "啟動失敗：" + error.message;

  } finally {

    starting = false;

    cameraButton.disabled = false;
  }
}

// =====================================
// Canvas 尺寸
// =====================================

function resizeCanvas() {

  canvas.width = mirror.clientWidth;
  canvas.height = mirror.clientHeight;

  personCanvas.width = mirror.clientWidth;
  personCanvas.height = mirror.clientHeight;
}

window.addEventListener(
  "resize",
  resizeCanvas
);

resizeCanvas();

// =====================================
// 計算影像顯示比例
// =====================================

function getDisplayRect() {

  const vw = video.videoWidth;
  const vh = video.videoHeight;

  const cw = canvas.width;
  const ch = canvas.height;

  if (!vw || !vh) return null;

  const scale = Math.min(
    cw / vw,
    ch / vh
  );

  const dw = vw * scale;
  const dh = vh * scale;

  return {

    dw: dw,
    dh: dh,

    dx: (cw - dw) / 2,
    dy: (ch - dh) / 2
  };
}

// =====================================
// 座標轉換與鏡像
// =====================================

function mapPoint(point) {

  const rect = getDisplayRect();

  if (!rect) {

    return {
      x: 0,
      y: 0
    };
  }

  return {

    x: canvas.width -
      (point.x * rect.dw + rect.dx),

    y: point.y * rect.dh + rect.dy
  };
}

// =====================================
// 頭部與脖子即時去背
// =====================================

function drawPerson(landmarks, now) {

  // 原始場景模式不執行去背模型

  if (!previewEnabled) return;

  personCtx.clearRect(
    0,
    0,
    personCanvas.width,
    personCanvas.height
  );

  if (!imageSegmenter) return;

  const rect = getDisplayRect();

  if (!rect) return;

  const vw = video.videoWidth;
  const vh = video.videoHeight;

  // 降低分割執行頻率

  if (
    now - lastSegmentTime >= SEGMENT_INTERVAL
  ) {

    lastSegmentTime = now;

    imageSegmenter.segmentForVideo(

      video,

      now,

      (result) => {

        const mask = result.categoryMask;

        if (!mask) {

          hasSegmentFrame = false;

          return;
        }

        const categories =
          mask.getAsUint8Array();

        const mw = mask.width;
        const mh = mask.height;

        if (
          maskCanvas.width !== mw ||
          maskCanvas.height !== mh
        ) {

          maskCanvas.width = mw;
          maskCanvas.height = mh;
        }

        const maskImage =
          maskCtx.createImageData(mw, mh);

        // 臉部特徵點

        const forehead = landmarks[10];
        const chin = landmarks[152];

        const cheek1 = landmarks[234];
        const cheek2 = landmarks[454];

        const faceHeight = Math.max(

          0.01,

          Math.abs(
            chin.y - forehead.y
          )
        );

        const faceWidth = Math.max(

          0.01,

          Math.abs(
            cheek2.x - cheek1.x
          )
        );

        const centerX =
          (cheek1.x + cheek2.x) / 2;

        // 脖子範圍

        const neckTop =
          chin.y - faceHeight * 0.15;

        const neckBottom =
          chin.y + faceHeight * NECK_LENGTH;

        const neckHalfWidth =
          faceWidth * NECK_WIDTH;

        // 頭部範圍

        const headTop =
          forehead.y - faceHeight * 0.85;

        const headBottom =
          chin.y + faceHeight * 0.10;

        // 建立像素遮罩

        for (
          let i = 0;
          i < categories.length;
          i++
        ) {

          const category = categories[i];

          const x =
            (i % mw + 0.5) / mw;

          const y =
            (Math.floor(i / mw) + 0.5) / mh;

          const insideNeck =

            y >= neckTop &&

            y <= neckBottom &&

            Math.abs(x - centerX)
              <= neckHalfWidth;

          const insideHead =

            y >= headTop &&

            y <= headBottom &&

            Math.abs(x - centerX)
              <= faceWidth * 0.9;

          const insideHair =

            Math.abs(x - centerX)
              <= faceWidth * 1.3;

          // 模型類別：
          // 0 = 背景
          // 1 = 頭髮
          // 2 = 身體皮膚
          // 3 = 臉部皮膚
          // 4 = 衣服
          // 5 = 配件

          const keepPixel =

            (category === 1 && insideHair) ||

            (category === 3 && insideHead) ||

            (
              category === 2 &&
              (insideNeck || insideHead)
            );

          const p = i * 4;

          maskImage.data[p] = 255;

          maskImage.data[p + 1] = 255;

          maskImage.data[p + 2] = 255;

          maskImage.data[p + 3] =
            keepPixel ? 255 : 0;
        }

        maskCtx.putImageData(
          maskImage,
          0,
          0
        );

        // 暫存攝影機影像

        if (
          segmentCanvas.width !== vw ||
          segmentCanvas.height !== vh
        ) {

          segmentCanvas.width = vw;
          segmentCanvas.height = vh;
        }

        segmentCtx.globalCompositeOperation =
          "source-over";

        segmentCtx.clearRect(
          0,
          0,
          vw,
          vh
        );

        segmentCtx.drawImage(
          video,
          0,
          0,
          vw,
          vh
        );

        // 套用遮罩

        segmentCtx.globalCompositeOperation =
          "destination-in";

        segmentCtx.imageSmoothingEnabled = true;

        segmentCtx.drawImage(
          maskCanvas,
          0,
          0,
          vw,
          vh
        );

        segmentCtx.globalCompositeOperation =
          "source-over";

        hasSegmentFrame = true;
      }
    );
  }

  // 顯示去背影像

  if (hasSegmentFrame) {

    personCtx.save();

    // 左右鏡像

    personCtx.translate(
      personCanvas.width,
      0
    );

    personCtx.scale(-1, 1);

    personCtx.drawImage(

      segmentCanvas,

      rect.dx,
      rect.dy,

      rect.dw,
      rect.dh
    );

    personCtx.restore();
  }
}

// =====================================
// 臉部定位判斷
// =====================================

function checkAlignment(landmarks) {

  const forehead =
    mapPoint(landmarks[10]);

  const chin =
    mapPoint(landmarks[152]);

  const cheek1 =
    mapPoint(landmarks[234]);

  const cheek2 =
    mapPoint(landmarks[454]);

  const centerX =
    (cheek1.x + cheek2.x) / 2;

  const centerY =
    (forehead.y + chin.y) / 2;

  const faceWidth =
    Math.abs(cheek1.x - cheek2.x);

  const faceHeight =
    Math.abs(forehead.y - chin.y);

  const guide =
    guideFrame.getBoundingClientRect();

  const container =
    mirror.getBoundingClientRect();

  const guideX =
    guide.left - container.left +
    guide.width / 2;

  const guideY =
    guide.top - container.top +
    guide.height / 2;

  // 左右位置

  if (
    centerX < guideX - guide.width * 0.18
  ) {

    return {
      ready: false,
      message: "請稍微向畫面右側移動"
    };
  }

  if (
    centerX > guideX + guide.width * 0.18
  ) {

    return {
      ready: false,
      message: "請稍微向畫面左側移動"
    };
  }

  // 上下位置

  if (
    centerY < guideY - guide.height * 0.18
  ) {

    return {
      ready: false,
      message: "請稍微向下移動"
    };
  }

  if (
    centerY > guideY + guide.height * 0.18
  ) {

    return {
      ready: false,
      message: "請稍微向上移動"
    };
  }

  // 拍攝距離

  if (

    faceWidth < guide.width * 0.30 ||

    faceHeight < guide.height * 0.25

  ) {

    return {
      ready: false,
      message: "請稍微靠近鏡面"
    };
  }

  if (

    faceWidth > guide.width * 0.95 ||

    faceHeight > guide.height * 0.90

  ) {

    return {
      ready: false,
      message: "請稍微遠離鏡面"
    };
  }

  // 頭部傾斜角度

  const eye1 =
    mapPoint(landmarks[33]);

  const eye2 =
    mapPoint(landmarks[263]);

  const angle = Math.atan2(

    Math.abs(eye2.y - eye1.y),

    Math.abs(eye2.x - eye1.x)

  ) * 180 / Math.PI;

  if (angle > 15) {

    return {
      ready: false,
      message: "請將頭部擺正"
    };
  }

  return {
    ready: true,
    message: "已對準，請保持位置"
  };
}

// =====================================
// 即時臉部偵測
// =====================================

function detectFace() {

  if (!cameraStream) return;

  try {

    if (

      video.readyState >= 2 &&

      video.currentTime !== lastVideoTime

    ) {

      lastVideoTime = video.currentTime;

      const now = performance.now();

      const result =
        faceLandmarker.detectForVideo(
          video,
          now
        );

      // 清除上一幀標註

      ctx.clearRect(
        0,
        0,
        canvas.width,
        canvas.height
      );

      if (result.faceLandmarks.length > 0) {

        currentLandmarks =
          result.faceLandmarks[0];

        lastFaceTime = now;

        // 只有去背模式才執行 Image Segmenter

        if (previewEnabled) {

          drawPerson(
            currentLandmarks,
            now
          );
        }

        // 拍照定位

        if (currentState === "scanning") {

          processAlignment(
            currentLandmarks,
            now
          );
        }

        // 即時標註

        if (currentState === "result") {

          drawAnnotations(
            currentLandmarks
          );
        }

      } else {

        currentLandmarks = null;

        hasSegmentFrame = false;

        lastSegmentTime = -Infinity;

        alignedStart = null;

        countdown.hidden = true;

        clearCanvas();

        if (currentState === "scanning") {

          guideFrame.classList.remove("ready");

          guideFrame.classList.add("not-ready");

          statusMessage.textContent =
            "請站在鏡面前方";
        }

        // 十秒未偵測到臉部

        if (
          now - lastFaceTime >= ABSENCE_DURATION
        ) {

          stopCamera();

          return;
        }
      }
    }

    animationId =
      requestAnimationFrame(detectFace);

  } catch (error) {

    console.error("偵測錯誤：", error);

    stopCamera();

    voiceArea.hidden = true;

    statusMessage.hidden = false;

    statusMessage.textContent =
      "偵測發生錯誤：" + error.message;
  }
}

// =====================================
// 三秒倒數
// =====================================

function processAlignment(landmarks, now) {

  const position =
    checkAlignment(landmarks);

  statusMessage.textContent =
    position.message;

  if (!position.ready) {

    alignedStart = null;

    countdown.hidden = true;

    guideFrame.classList.remove("ready");

    guideFrame.classList.add("not-ready");

    return;
  }

  guideFrame.classList.remove("not-ready");

  guideFrame.classList.add("ready");

  if (alignedStart === null) {

    alignedStart = now;
  }

  const elapsed =
    now - alignedStart;

  const remaining = Math.ceil(

    (CAPTURE_DURATION - elapsed) / 1000

  );

  if (remaining > 0) {

    countdown.hidden = false;

    countdown.textContent = remaining;

  } else {

    countdown.hidden = true;

    takePhoto();
  }
}

// =====================================
// 自動拍照
// =====================================

function takePhoto() {

  if (

    currentState !== "scanning" ||

    !video.videoWidth

  ) return;

  const photoCanvas =
    document.createElement("canvas");

  photoCanvas.width = video.videoWidth;

  photoCanvas.height = video.videoHeight;

  const photoCtx =
    photoCanvas.getContext("2d");

  // 擷取原始照片，保留於本機記憶體

  photoCtx.drawImage(

    video,

    0,
    0,

    photoCanvas.width,
    photoCanvas.height
  );

  photoData =
    photoCanvas.toDataURL(
      "image/jpeg",
      0.85
    );

  console.log("照片擷取完成");

  // 閃光動畫

  flash.classList.remove("active");

  void flash.offsetWidth;

  flash.classList.add("active");

  alignedStart = null;

  setState("analyzing");

  speak("拍攝完成");

  prepareAnalysis();
}

// =====================================
// AI 分析預留功能
// 目前不傳送照片至外部服務
// =====================================

function prepareAnalysis() {

  const activeSession = sessionId;

  statusMessage.textContent =
    "影像已擷取，正在準備分析";

  setTimeout(() => {

    if (

      activeSession !== sessionId ||

      currentState !== "analyzing"

    ) return;

    setState("result");

    if (demoEnabled) {

      createDemoAnnotations();

    } else {

      statusMessage.textContent =
        "拍攝完成，AI 分析功能尚未串接";
    }

  }, 1800);
}

// =====================================
// 示範標註
// 並非真正的 AI 分析結果
// =====================================

function createDemoAnnotations() {

  annotations = [

    {
      landmarkIndex: 151,

      title: "額頭區域",

      description: "位置追蹤示範",

      direction: "right"
    },

    {
      landmarkIndex: 425,

      title: "臉頰區域",

      description: "位置追蹤示範",

      direction: "left"
    }
  ];

  statusMessage.textContent =
    "示範模式・非 AI 分析結果";

  speak(
    "目前正在展示臉部區域的位置追蹤功能"
  );
}

// =====================================
// 繪製即時標註
// =====================================

function drawAnnotations(landmarks) {

  const cheek1 =
    mapPoint(landmarks[234]);

  const cheek2 =
    mapPoint(landmarks[454]);

  const faceWidth = Math.hypot(

    cheek2.x - cheek1.x,

    cheek2.y - cheek1.y
  );

  const radius = Math.max(

    12,

    faceWidth * 0.10
  );

  const fontSize = Math.max(

    12,

    Math.min(
      20,
      canvas.width * 0.023
    )
  );

  annotations.forEach(item => {

    const point =
      landmarks[item.landmarkIndex];

    if (!point) return;

    const position = mapPoint(point);

    const x = position.x;
    const y = position.y;

    ctx.save();

    ctx.strokeStyle = "#ffffff";
    ctx.fillStyle = "#ffffff";

    ctx.lineWidth = 1.8;

    ctx.font =
      `${fontSize}px sans-serif`;

    ctx.shadowColor = "#000";

    ctx.shadowBlur = 5;

    // 圓圈

    ctx.beginPath();

    ctx.arc(

      x,
      y,

      radius,

      0,

      Math.PI * 2
    );

    ctx.stroke();

    // 計算文字寬度

    const textWidth = Math.max(

      ctx.measureText(item.title).width,

      ctx.measureText(item.description).width
    );

    // 優先選擇有空間的一側

    let direction =
      item.direction === "left" ? -1 : 1;

    if (

      direction === 1 &&

      x + radius + textWidth + 50 > canvas.width

    ) {

      direction = -1;
    }

    if (

      direction === -1 &&

      x - radius - textWidth - 50 < 0

    ) {

      direction = 1;
    }

    // 引導線起點

    const lineStartX =
      x + radius * 0.7 * direction;

    const lineStartY =
      y - radius * 0.7;

    // 將文字向畫面外側移動

    let textX;

    if (direction === 1) {

      textX = Math.max(

        x + radius + 35,

        Math.max(
          cheek1.x,
          cheek2.x
        ) + 25
      );

    } else {

      textX = Math.min(

        x - radius - textWidth - 35,

        Math.min(
          cheek1.x,
          cheek2.x
        ) - textWidth - 25
      );
    }

    textX = Math.max(

      8,

      Math.min(

        textX,

        canvas.width - textWidth - 16
      )
    );

    const textY = Math.max(

      90,

      Math.min(

        y - 35,

        canvas.height - 100
      )
    );

    const lineEndX =

      direction === 1

        ? textX - 8

        : textX + textWidth + 8;

    // 繪製引導線

    ctx.beginPath();

    ctx.moveTo(

      lineStartX,

      lineStartY
    );

    ctx.lineTo(

      lineStartX + 20 * direction,

      textY
    );

    ctx.lineTo(

      lineEndX,

      textY
    );

    ctx.stroke();

    // 黑色文字底板

    ctx.shadowBlur = 0;

    ctx.fillStyle =
      "rgba(0, 0, 0, 0.85)";

    ctx.fillRect(

      textX - 6,

      textY - fontSize - 7,

      textWidth + 12,

      fontSize * 2 + 15
    );

    // 標題

    ctx.fillStyle = "#ffffff";

    ctx.fillText(

      item.title,

      textX,

      textY - 5
    );

    // 說明文字

    ctx.fillStyle = "#cccccc";

    ctx.fillText(

      item.description,

      textX,

      textY + fontSize + 3
    );

    ctx.restore();
  });
}

// =====================================
// 中文語音
// =====================================

function speak(text) {

  if (!("speechSynthesis" in window)) {

    return;
  }

  speechSynthesis.cancel();

  const utterance =
    new SpeechSynthesisUtterance(text);

  utterance.lang = "zh-TW";

  utterance.rate = 0.9;

  utterance.pitch = 1;

  speechSynthesis.speak(utterance);
}

// =====================================
// 停止攝影機
// =====================================

function stopCamera() {

  sessionId++;

  if (animationId !== null) {

    cancelAnimationFrame(animationId);

    animationId = null;
  }

  if (cameraStream) {

    cameraStream.getTracks().forEach(

      track => track.stop()
    );

    cameraStream = null;
  }

  video.pause();

  video.srcObject = null;

  alignedStart = null;

  currentLandmarks = null;

  photoData = null;

  annotations = [];

  hasSegmentFrame = false;

  lastSegmentTime = -Infinity;

  segmentCtx.clearRect(

    0,
    0,

    segmentCanvas.width,

    segmentCanvas.height
  );

  if ("speechSynthesis" in window) {

    speechSynthesis.cancel();
  }

  clearCanvas();

  // 關閉攝影機時隱藏原始場景

  updatePreviewMode();

  setState("standby");
}

// =====================================
// 攝影機按鈕
// =====================================

cameraButton.addEventListener(

  "click",

  () => {

    if (cameraStream) {

      stopCamera();

    } else {

      startCamera();
    }
  }
);

// =====================================
// 去背與原始場景切換
// =====================================

previewButton.addEventListener(

  "click",

  () => {

    // 切換去背狀態

    previewEnabled = !previewEnabled;

    hasSegmentFrame = false;

    lastSegmentTime = -Infinity;

    // 清除上一張去背影像

    personCtx.clearRect(

      0,
      0,

      personCanvas.width,

      personCanvas.height
    );

    // 清除暫存去背影像

    segmentCtx.clearRect(

      0,
      0,

      segmentCanvas.width,

      segmentCanvas.height
    );

    // 更新攝影機顯示模式

    updatePreviewMode();

    console.log(

      previewEnabled

        ? "已切換至黑色背景去背模式"

        : "已切換至原始攝影機場景"
    );
  }
);

// =====================================
// 示範標註切換
// =====================================

demoButton.addEventListener(

  "click",

  () => {

    demoEnabled = !demoEnabled;

    demoButton.classList.toggle(

      "active",

      demoEnabled
    );

    demoButton.textContent =

      demoEnabled

        ? "關閉示範"

        : "示範標註";

    if (currentState === "result") {

      if (demoEnabled) {

        createDemoAnnotations();

      } else {

        annotations = [];

        statusMessage.textContent =
          "拍攝完成，AI 分析功能尚未串接";
      }
    }
  }
);

// =====================================
// 語音按鈕
// =====================================

voiceButton.addEventListener(

  "click",

  () => {

    speak(
      "你好，歡迎使用照見。請點擊右上角的攝影機，開始影像紀錄。"
    );
  }
);

// =====================================
// 全螢幕
// =====================================

fullscreenButton.addEventListener(

  "click",

  async () => {

    try {

      if (!document.fullscreenElement) {

        if (mirror.requestFullscreen) {

          await mirror.requestFullscreen();

        } else {

          statusMessage.hidden = false;

          statusMessage.textContent =
            "此瀏覽器不支援網頁全螢幕";
        }

      } else {

        await document.exitFullscreen();
      }

    } catch (error) {

      console.error(error);
    }
  }
);

// =====================================
// 離開網站時關閉攝影機
// =====================================

window.addEventListener(

  "pagehide",

  stopCamera
);

// =====================================
// 初始狀態
// =====================================

updatePreviewMode();

setState("standby");