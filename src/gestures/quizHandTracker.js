import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const OPTION_LETTERS = ['A', 'B', 'C', 'D'];
const FIST_HOLD_MS = 480;
const NEXT_HOLD_MS = 450;

function dist2D(a, b, aspect = 1) {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

function isMobileBrowser() {
  return (
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    ('ontouchstart' in window &&
      navigator.maxTouchPoints > 0 &&
      Math.min(window.innerWidth, window.innerHeight) <= 1024)
  );
}

export class QuizHandTracker {
  constructor({
    videoEl,
    canvasEl,
    getQuizState,
    onSelectOption,
    onConfirmProgress,
    onConfirmAnswer,
    onNextProgress,
    onNextQuestion,
    onStatus,
    onTelemetry,
    onProgress,
  }) {
    this.videoEl = videoEl;
    this.canvasEl = canvasEl;
    this.ctx = canvasEl.getContext('2d');

    this.getQuizState = getQuizState;
    this.onSelectOption = onSelectOption;
    this.onConfirmProgress = onConfirmProgress;
    this.onConfirmAnswer = onConfirmAnswer;
    this.onNextProgress = onNextProgress;
    this.onNextQuestion = onNextQuestion;
    this.onStatus = onStatus;
    this.onTelemetry = onTelemetry;
    this.onProgress = onProgress;

    this.landmarker = null;
    this.activeDelegate = null;
    this.stream = null;
    this.running = false;
    this.rafId = null;
    this.lastVideoTime = -1;
    this.lastDetectTs = 0;
    this.consecutiveErrors = 0;

    // Debouncing & hold states
    this.handPresent = false;
    this.pendingPose = null;
    this.pendingPoseFrames = 0;
    this.fistStartTs = 0;
    this.fistTriggered = false;
    this.nextStartTs = 0;
    this.nextTriggered = false;
    this.waitForRelease = false;
    this.questionLoadedAt = 0;
    this.xHistory = [];
    this.lastWaveTs = 0;
    this.ringProgress = 0;
    this.ringColor = '#f5b841';
  }

  async _fetchWithProgress(url, onChunk) {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`资源下载失败 (${res.status}): ${url}`);
    }
    const contentLength = Number(res.headers.get('content-length') || 0);
    if (!res.body || !res.body.getReader) {
      const buf = new Uint8Array(await res.arrayBuffer());
      onChunk?.(buf.byteLength, buf.byteLength);
      return buf;
    }

    const reader = res.body.getReader();
    const chunks = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.byteLength;
      onChunk?.(loaded, contentLength);
    }

    const combined = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return combined;
  }

  async _createLandmarker(forceCpu = false) {
    const baseUrl = new URL('./', document.baseURI).href;
    const wasmPath = `${baseUrl}mediapipe/wasm`;
    const modelPath = `${baseUrl}mediapipe/hand_landmarker.task`;

    this.onProgress?.({
      visible: true,
      percent: 8,
      stage: '1/3 加载手势引擎 (WASM)',
      detail: '准备本地推理环境…',
    });

    try {
      await this._fetchWithProgress(`${wasmPath}/vision_wasm_internal.wasm`, (loaded, total) => {
        const estTotal = total || 14936533;
        const frac = Math.min(loaded / estTotal, 1);
        const pct = Math.round(8 + frac * 50);
        this.onProgress?.({
          visible: true,
          percent: pct,
          stage: '1/3 加载手势引擎 (WASM)',
          detail: `${(loaded / 1048576).toFixed(1)} / ${(estTotal / 1048576).toFixed(1)} MB`,
        });
      });
    } catch {
      // FilesetResolver will retry cleanly
    }

    this.onProgress?.({
      visible: true,
      percent: 58,
      stage: '2/3 加载五指识别模型',
      detail: '0.0 / 7.5 MB',
    });

    const modelBuffer = await this._fetchWithProgress(modelPath, (loaded, total) => {
      const estTotal = total || 7819105;
      const frac = Math.min(loaded / estTotal, 1);
      const pct = Math.round(58 + frac * 32);
      this.onProgress?.({
        visible: true,
        percent: pct,
        stage: '2/3 加载五指识别模型',
        detail: `${(loaded / 1048576).toFixed(1)} / ${(estTotal / 1048576).toFixed(1)} MB`,
      });
    });

    this.onProgress?.({
      visible: true,
      percent: 93,
      stage: '3/3 初始化手势推理引擎…',
      detail: '正在唤醒五指骨架追踪',
    });

    const vision = await FilesetResolver.forVisionTasks(wasmPath);
    const preferCpu = forceCpu || isMobileBrowser();
    const delegates = preferCpu ? ['CPU'] : ['GPU', 'CPU'];

    let lastErr = null;
    for (const delegate of delegates) {
      try {
        const instance = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetBuffer: modelBuffer,
            delegate,
          },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.42,
          minHandPresenceConfidence: 0.42,
          minTrackingConfidence: 0.42,
        });
        this.activeDelegate = delegate;
        this.onProgress?.({
          visible: true,
          percent: 100,
          stage: '手势识别已就绪',
          detail: `推理模式: ${delegate} · 伸出 1-4 指选题`,
        });
        setTimeout(() => this.onProgress?.({ visible: false }), 550);
        return instance;
      } catch (err) {
        lastErr = err;
      }
    }
    this.onProgress?.({ visible: false });
    throw lastErr || new Error('无法初始化手势模型');
  }

  async start(onCameraOpened) {
    if (this.running) return;

    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const message = '摄像头需要 HTTPS 或 localhost 环境（键盘 1-4 与鼠标点击可正常刷题）';
      this.onStatus?.('error', message);
      throw new Error(message);
    }

    try {
      this.onStatus?.('loading', '正在开启前置摄像头…');
      const isPortrait = window.innerHeight > window.innerWidth;

      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: isPortrait ? 480 : 640 },
            height: { ideal: isPortrait ? 640 : 480 },
            facingMode: { ideal: 'user' },
          },
          audio: false,
        });
      } catch {
        this.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
          audio: false,
        });
      }

      this.videoEl.srcObject = this.stream;
      this.videoEl.playsInline = true;
      this.videoEl.muted = true;
      this.videoEl.setAttribute('playsinline', 'true');
      this.videoEl.setAttribute('webkit-playsinline', 'true');
      await this.videoEl.play();

      onCameraOpened?.();

      if (!this.landmarker) {
        this.onStatus?.('loading', '摄像头已开 · 正在加载模型…');
        this.onTelemetry?.('加载模型中…', 'idle');
        this.landmarker = await this._createLandmarker(false);
      }

      this._syncCanvasSize();
      this.running = true;
      this.consecutiveErrors = 0;
      this.lastVideoTime = -1;
      this._resetHolds();
      this.onStatus?.('live', `手势识别中 (${this.activeDelegate}) · 1-4指选题，握拳确认`);
      this.onTelemetry?.('举起单手 · 1-4指选题', 'ready');
      this._loop();
    } catch (err) {
      this.onProgress?.({ visible: false });
      this.stop();
      const message =
        err?.name === 'NotAllowedError'
          ? '摄像头权限被拒绝，请在浏览器地址栏允许访问摄像头'
          : err?.name === 'NotFoundError'
            ? '未检测到摄像头，可直接使用鼠标或键盘 1-4 刷题'
            : `手势启动失败：${err?.message || '请检查权限'}`;
      this.onStatus?.('error', message);
      throw err;
    }
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.videoEl) {
      this.videoEl.srcObject = null;
    }
    this.ctx.clearRect(0, 0, this.canvasEl.width, this.canvasEl.height);
    this.handPresent = false;
    this._resetHolds();
    this.onStatus?.('idle', '手势未开启 · 支持点击或键盘 1-4 / Enter');
    this.onTelemetry?.('摄像头已关闭', 'idle');
  }

  resetForNewQuestion({ fromGesture = false } = {}) {
    this._resetHolds();
    this.questionLoadedAt = Math.round(performance.now());
    this.waitForRelease = Boolean(fromGesture);
  }

  _resetHolds() {
    this.pendingPose = null;
    this.pendingPoseFrames = 0;
    this.fistStartTs = 0;
    this.fistTriggered = false;
    this.nextStartTs = 0;
    this.nextTriggered = false;
    this.xHistory = [];
    this.ringProgress = 0;
    this.onConfirmProgress?.(0);
    this.onNextProgress?.(0);
  }

  _syncCanvasSize() {
    const vw = this.videoEl.videoWidth;
    const vh = this.videoEl.videoHeight;
    if (vw > 0 && vh > 0 && (this.canvasEl.width !== vw || this.canvasEl.height !== vh)) {
      this.canvasEl.width = vw;
      this.canvasEl.height = vh;
    }
  }

  async _fallbackToCpu() {
    try {
      this.onStatus?.('loading', '切换兼容模式 (CPU)…');
      this.landmarker?.close?.();
      this.landmarker = await this._createLandmarker(true);
      this.consecutiveErrors = 0;
      this.onStatus?.('live', '手势识别中 (CPU) · 1-4指选题，握拳确认');
    } catch (err) {
      this.onStatus?.('error', `手势推理失败：${err?.message || '浏览器不支持'}`);
      this.stop();
    }
  }

  _loop() {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(() => this._loop());

    if (!this.landmarker) return;
    if (this.videoEl.readyState < 2 || this.videoEl.videoWidth === 0 || this.videoEl.videoHeight === 0) return;

    this._syncCanvasSize();

    if (this.videoEl.currentTime === this.lastVideoTime) return;
    this.lastVideoTime = this.videoEl.currentTime;

    const now = Math.max(Math.round(performance.now()), this.lastDetectTs + 1);
    this.lastDetectTs = now;

    let result;
    try {
      result = this.landmarker.detectForVideo(this.videoEl, now);
      this.consecutiveErrors = 0;
    } catch {
      this.consecutiveErrors++;
      if (this.consecutiveErrors >= 3 && this.activeDelegate !== 'CPU') {
        this.landmarker = null;
        this._fallbackToCpu();
      }
      return;
    }

    this.ctx.clearRect(0, 0, this.canvasEl.width, this.canvasEl.height);

    if (result?.landmarks && result.landmarks.length > 0) {
      const lm = result.landmarks[0];
      this.handPresent = true;
      this._analyzeLandmarks(lm, now);
      this._drawSkeleton(lm);
    } else {
      if (this.handPresent) {
        this.handPresent = false;
        this.waitForRelease = false;
        this._resetHolds();
        this.onTelemetry?.('等待伸手…', 'ready');
      }
    }
  }

  _analyzeLandmarks(lm, now) {
    const wrist = lm[0];
    const vw = this.canvasEl.width || 640;
    const vh = this.canvasEl.height || 480;
    const aspect = vw / vh;
    const d = (a, b) => dist2D(a, b, aspect);

    const handScale = Math.max(d(wrist, lm[9]), 0.05);

    // Aspect-corrected, tilt-tolerant finger extension check (works reliably on angled portrait mobile cameras)
    const isFingerOpen = (tip, pip, mcp) => {
      const tipDist = d(lm[tip], wrist);
      const pipDist = d(lm[pip], wrist);
      const mcpDist = d(lm[mcp], wrist);
      return tipDist > pipDist * 1.035 && tipDist > mcpDist * 1.1;
    };

    const indexOpen = isFingerOpen(8, 6, 5);
    const middleOpen = isFingerOpen(12, 10, 9);
    const ringOpen = isFingerOpen(16, 14, 13);
    const pinkyOpen = isFingerOpen(20, 18, 17);

    // Aspect-corrected thumb abduction check using distance to middle MCP (9) & index MCP (5):
    // Spread 5-finger palm has thumb tip far from middle knuckle (>0.62*scale);
    // Tucked 4-finger (D) folds thumb inward toward palm (<0.52*scale).
    const thumbToMidMcp = d(lm[4], lm[9]) / handScale;
    const thumbToIndexMcp = d(lm[4], lm[5]) / handScale;
    const thumbToPinkyRatio = d(lm[4], lm[17]) / Math.max(d(lm[3], lm[17]), 0.001);
    const thumbClearlyOpen =
      (thumbToMidMcp > 0.6 && thumbToIndexMcp > 0.34) ||
      (thumbToPinkyRatio > 1.08 && thumbToIndexMcp > 0.38);
    const thumbClearlyTucked =
      thumbToMidMcp < 0.52 || thumbToIndexMcp < 0.31;

    const fourCount =
      (indexOpen ? 1 : 0) +
      (middleOpen ? 1 : 0) +
      (ringOpen ? 1 : 0) +
      (pinkyOpen ? 1 : 0);

    const state = this.getQuizState?.() || {
      phase: 'answering',
      selectedOption: null,
      revealedAt: 0,
    };

    // Wave detection in revealed phase for quick "Next Question"
    const palmX = (lm[0].x + lm[5].x + lm[9].x + lm[13].x + lm[17].x) / 5;
    if (state.phase === 'revealed' && now - state.revealedAt > 850) {
      this.xHistory.push({ x: palmX, t: now });
      while (this.xHistory.length > 0 && now - this.xHistory[0].t > 560) {
        this.xHistory.shift();
      }
      if (this.xHistory.length >= 5 && now - this.lastWaveTs > 1300) {
        let totalTravel = 0;
        let reversals = 0;
        let lastDir = 0;
        for (let i = 1; i < this.xHistory.length; i++) {
          const dx = this.xHistory[i].x - this.xHistory[i - 1].x;
          if (Math.abs(dx) > 0.015) {
            totalTravel += Math.abs(dx);
            const dir = Math.sign(dx);
            if (lastDir !== 0 && dir !== lastDir) reversals++;
            lastDir = dir;
          }
        }
        if (reversals >= 2 && totalTravel > 0.24) {
          this.lastWaveTs = now;
          this.resetForNewQuestion({ fromGesture: true });
          this.onTelemetry?.('👋 挥手 · 下一题', 'next');
          this.onNextQuestion?.();
          return;
        }
      }
    } else {
      this.xHistory = [];
    }

    // Determine pose: strictly distinguish 4-finger (D, thumb tucked) vs 5-finger (open palm neutral)
    let pose = null;
    if (fourCount === 0) {
      pose = 'fist';
    } else if (fourCount >= 1 && fourCount <= 3) {
      pose = `finger_${fourCount}`;
    } else if (fourCount === 4) {
      if (thumbClearlyOpen) {
        pose = 'open_palm';
      } else if (thumbClearlyTucked) {
        pose = 'finger_4';
      } else {
        // Ambiguous zone between 4 and 5 fingers -> treat as safe neutral palm so D is never misfired!
        pose = 'open_palm';
      }
    }

    if (pose === this.pendingPose) {
      this.pendingPoseFrames++;
    } else {
      this.pendingPose = pose;
      this.pendingPoseFrames = 1;
    }

    // Wait for 3 stable frames (~90ms) to avoid transition jitter
    if (this.pendingPoseFrames < 3) {
      return;
    }

    if (state.phase === 'answering') {
      // Clear next-question hold
      this.nextStartTs = 0;
      this.nextTriggered = false;
      this.onNextProgress?.(0);

      // Post-next-question release latch: prevent leftover open-palm/4-finger from misfiring on the new question
      if (this.waitForRelease) {
        const sinceLoad = now - this.questionLoadedAt;
        if (pose === 'open_palm' || (pose === 'finger_4' && sinceLoad < 1100)) {
          this.ringProgress = 0;
          this.onConfirmProgress?.(0);
          this.onTelemetry?.('🖐 安全空档 · 收手或比 1-4 指选题', 'ready');
          return;
        }
        if (sinceLoad < 420) {
          return;
        }
        this.waitForRelease = false;
      }

      if (pose === 'open_palm') {
        // 5-finger open palm is ALWAYS a safe neutral resting pose during answering
        this.fistStartTs = 0;
        this.fistTriggered = false;
        this.ringProgress = 0;
        this.onConfirmProgress?.(0);
        this.onTelemetry?.('🖐 五指空档（收拇指选 D）', 'ready');
        return;
      }

      if (pose?.startsWith('finger_')) {
        const count = Number(pose.split('_')[1]);
        const letter = OPTION_LETTERS[count - 1];
        this.fistStartTs = 0;
        this.fistTriggered = false;
        this.ringProgress = 0;
        this.onConfirmProgress?.(0);

        this.onTelemetry?.(`☝️ ${count} 指 → 选项 ${letter}`, 'select');
        if (state.selectedOption !== letter) {
          this.onSelectOption?.(letter);
        }
      } else if (pose === 'fist') {
        if (!state.selectedOption) {
          this.fistStartTs = 0;
          this.ringProgress = 0;
          this.onConfirmProgress?.(0);
          this.onTelemetry?.('✊ 握拳 · 请先伸 1-4 指选题', 'ready');
          return;
        }

        if (!this.fistStartTs) {
          this.fistStartTs = now;
        }
        const elapsed = now - this.fistStartTs;
        const prog = Math.min(elapsed / FIST_HOLD_MS, 1);
        this.ringProgress = prog;
        this.ringColor = '#f5b841';
        this.onConfirmProgress?.(prog);
        this.onTelemetry?.(
          `✊ 握拳确认 ${state.selectedOption} (${Math.round(prog * 100)}%)`,
          'confirm'
        );

        if (prog >= 1 && !this.fistTriggered) {
          this.fistTriggered = true;
          this.ringProgress = 0;
          this.onConfirmProgress?.(0);
          this.onConfirmAnswer?.();
        }
      }
    } else if (state.phase === 'revealed') {
      // Clear confirm hold
      this.fistStartTs = 0;
      this.fistTriggered = false;
      this.onConfirmProgress?.(0);

      // Brief grace period after reveal so user sees the result
      if (now - state.revealedAt < 850) {
        this.ringProgress = 0;
        this.onNextProgress?.(0);
        this.onTelemetry?.('已锁定答案 · 查看解析', 'ready');
        return;
      }

      if (pose === 'open_palm') {
        if (!this.nextStartTs) {
          this.nextStartTs = now;
        }
        const elapsed = now - this.nextStartTs;
        const prog = Math.min(elapsed / NEXT_HOLD_MS, 1);
        this.ringProgress = prog;
        this.ringColor = '#22c55e';
        this.onNextProgress?.(prog);
        this.onTelemetry?.(`🖐 张掌下一题 (${Math.round(prog * 100)}%)`, 'next');

        if (prog >= 1 && !this.nextTriggered) {
          this.nextTriggered = true;
          this.ringProgress = 0;
          this.onNextProgress?.(0);
          this.resetForNewQuestion({ fromGesture: true });
          this.onNextQuestion?.();
        }
      } else {
        this.nextStartTs = 0;
        this.nextTriggered = false;
        this.ringProgress = 0;
        this.onNextProgress?.(0);
        this.onTelemetry?.(`🖐 张开五指切题 (当前${fourCount}指)`, 'ready');
      }
    }
  }

  _drawSkeleton(lm) {
    const ctx = this.ctx;
    const w = this.canvasEl.width;
    const h = this.canvasEl.height;

    ctx.save();
    ctx.strokeStyle = 'rgba(245, 184, 65, 0.9)';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = 'rgba(245, 184, 65, 0.85)';
    ctx.shadowBlur = 8;

    for (const [a, b] of HAND_CONNECTIONS) {
      ctx.beginPath();
      ctx.moveTo(lm[a].x * w, lm[a].y * h);
      ctx.lineTo(lm[b].x * w, lm[b].y * h);
      ctx.stroke();
    }

    const tips = new Set([4, 8, 12, 16, 20]);
    for (let i = 0; i < lm.length; i++) {
      const x = lm[i].x * w;
      const y = lm[i].y * h;
      const isTip = tips.has(i);
      ctx.fillStyle = isTip ? '#fff8e1' : '#f5b841';
      ctx.beginPath();
      ctx.arc(x, y, isTip ? 5.2 : 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw radial hold-progress ring around palm center when confirming or advancing
    if (this.ringProgress > 0.02) {
      const cx = ((lm[0].x + lm[9].x) * 0.5) * w;
      const cy = ((lm[0].y + lm[9].y) * 0.5) * h;
      const radius = Math.max(28, Math.min(w, h) * 0.13);

      ctx.shadowBlur = 12;
      ctx.shadowColor = this.ringColor;
      ctx.strokeStyle = 'rgba(255,255,255,0.22)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = this.ringColor;
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        radius,
        -Math.PI / 2,
        -Math.PI / 2 + Math.PI * 2 * this.ringProgress
      );
      ctx.stroke();
    }

    ctx.restore();
  }
}
