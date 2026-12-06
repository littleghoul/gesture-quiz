import './styles.css';
import { QuizHandTracker } from './gestures/quizHandTracker.js';
import { SoundEngine } from './audio/soundEngine.js';

const STORAGE_KEY = 'gesture_quiz_state_v1';
const LETTERS = ['A', 'B', 'C', 'D'];

const dom = {
  bankNameBadge: document.getElementById('bank-name-badge'),
  statProgress: document.getElementById('stat-progress'),
  statAccuracy: document.getElementById('stat-accuracy'),
  statStreak: document.getElementById('stat-streak'),
  wrongCountBadge: document.getElementById('wrong-count-badge'),

  modeBtns: Array.from(document.querySelectorAll('.mode-btn')),
  btnDrawer: document.getElementById('btn-drawer'),
  inputImportJson: document.getElementById('input-import-json'),
  btnMute: document.getElementById('btn-mute'),
  muteLabel: document.getElementById('mute-label'),
  btnCameraToggle: document.getElementById('btn-camera-toggle'),
  cameraBtnLabel: document.getElementById('camera-btn-label'),

  qNumber: document.getElementById('q-number'),
  qPrompt: document.getElementById('q-prompt'),
  btnPrev: document.getElementById('btn-prev'),
  btnSkip: document.getElementById('btn-skip'),

  diagramStage: document.getElementById('diagram-stage'),
  loadingBank: document.getElementById('loading-bank'),
  loadingBankText: document.getElementById('loading-bank-text'),
  qImage: document.getElementById('q-image'),
  emptyWrongState: document.getElementById('empty-wrong-state'),
  btnBackSeq: document.getElementById('btn-back-seq'),

  optionsGrid: document.getElementById('options-grid'),
  optionCards: Array.from(document.querySelectorAll('.option-card')),

  actionHint: document.getElementById('action-hint'),
  btnConfirm: document.getElementById('btn-confirm'),
  confirmBtnText: document.getElementById('confirm-btn-text'),
  btnNextMain: document.getElementById('btn-next-main'),
  nextProgressBg: document.getElementById('next-progress-bg'),
  nextBtnText: document.getElementById('next-btn-text'),

  explanationCard: document.getElementById('explanation-card'),
  expVerdict: document.getElementById('exp-verdict'),
  expAnswerBadge: document.getElementById('exp-answer-badge'),
  expBody: document.getElementById('exp-body'),
  expImages: document.getElementById('exp-images'),

  cameraVideo: document.getElementById('camera-video'),
  skeletonCanvas: document.getElementById('skeleton-canvas'),
  cameraCard: document.getElementById('camera-card'),
  pipDragHandle: document.getElementById('pip-drag-handle'),
  btnHideCamBox: document.getElementById('btn-hide-cam-box'),
  btnPipClose: document.getElementById('btn-pip-close'),
  hiddenCamBanner: document.getElementById('hidden-cam-banner'),
  hiddenCamTelemetry: document.getElementById('hidden-cam-telemetry'),
  btnShowCamBox: document.getElementById('btn-show-cam-box'),
  cameraPlaceholder: document.getElementById('camera-placeholder'),
  btnStartCamCard: document.getElementById('btn-start-cam-card'),
  cameraStatusPill: document.getElementById('camera-status-pill'),
  cameraStatusMsg: document.getElementById('camera-status-msg'),
  telemetryPill: document.getElementById('telemetry-pill'),
  modelProgress: document.getElementById('model-progress'),
  modelProgressStage: document.getElementById('model-progress-stage'),
  modelProgressBar: document.getElementById('model-progress-bar'),
  modelProgressDetail: document.getElementById('model-progress-detail'),

  legendItems: Array.from(document.querySelectorAll('.legend-item')),
  toggleAutoNext: document.getElementById('toggle-auto-next'),
  btnResetProgress: document.getElementById('btn-reset-progress'),

  // Mobile sheet controls
  btnMobileSheet: document.getElementById('btn-mobile-sheet'),
  mobileSheetBackdrop: document.getElementById('mobile-sheet-backdrop'),
  mobileSheet: document.getElementById('mobile-sheet'),
  btnCloseSheet: document.getElementById('btn-close-sheet'),
  btnSheetDrawer: document.getElementById('btn-sheet-drawer'),
  inputImportJsonMobile: document.getElementById('input-import-json-mobile'),
  btnSheetMute: document.getElementById('btn-sheet-mute'),
  toggleAutoNextMobile: document.getElementById('toggle-auto-next-mobile'),
  btnResetProgressMobile: document.getElementById('btn-reset-progress-mobile'),

  drawerBackdrop: document.getElementById('drawer-backdrop'),
  questionDrawer: document.getElementById('question-drawer'),
  drawerSummary: document.getElementById('drawer-summary'),
  btnCloseDrawer: document.getElementById('btn-close-drawer'),
  filterChips: Array.from(document.querySelectorAll('.filter-chip')),
  drawerGrid: document.getElementById('drawer-grid'),

  lightbox: document.getElementById('lightbox'),
  lightboxImg: document.getElementById('lightbox-img'),
};

const sound = new SoundEngine();

const state = {
  questions: [],
  bankName: '图形推理',
  mode: 'sequential', // 'sequential' | 'random' | 'wrong'
  order: [], // array of question indices into state.questions
  cursor: 0, // current index in state.order

  phase: 'answering', // 'answering' | 'revealed'
  selectedOption: null,
  revealedAt: 0,

  // Persisted progress keyed by question index
  history: {}, // { [qIndex]: { chosen: 'A', correct: true } }
  streak: 0,
  autoNextOnCorrect: false,
  drawerFilter: 'all',
  autoNextTimer: null,
};

let tracker = null;
let cameraStealth = false;

function setCameraStealth(hidden) {
  cameraStealth = Boolean(hidden);
  dom.cameraCard?.classList.toggle('cam-stealth', cameraStealth);
  dom.hiddenCamBanner?.classList.toggle('hidden', !cameraStealth);
}

function loadSavedProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (saved && typeof saved === 'object') {
      state.history = saved.history || {};
      state.streak = Number(saved.streak || 0);
      state.autoNextOnCorrect = Boolean(saved.autoNextOnCorrect);
      if (typeof saved.lastCursor === 'number' && saved.lastCursor >= 0) {
        state.cursor = saved.lastCursor;
      }
    }
  } catch {
    // Ignore corrupt storage
  }
}

function saveProgress() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        history: state.history,
        streak: state.streak,
        autoNextOnCorrect: state.autoNextOnCorrect,
        lastCursor: state.mode === 'sequential' ? state.cursor : 0,
      })
    );
  } catch {
    // Ignore quota errors
  }
}

function getCurrentQuestionIndex() {
  if (!state.order.length) return -1;
  return state.order[state.cursor];
}

function getCurrentQuestion() {
  const idx = getCurrentQuestionIndex();
  if (idx < 0 || idx >= state.questions.length) return null;
  return state.questions[idx];
}

function buildOrder(mode, keepCurrentIdx = -1) {
  state.mode = mode;
  const total = state.questions.length;
  let list = [];

  if (mode === 'sequential') {
    list = Array.from({ length: total }, (_, i) => i);
  } else if (mode === 'random') {
    list = Array.from({ length: total }, (_, i) => i);
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
  } else if (mode === 'wrong') {
    list = Object.entries(state.history)
      .filter(([, rec]) => rec && !rec.correct)
      .map(([k]) => Number(k))
      .filter((i) => i >= 0 && i < total)
      .sort((a, b) => a - b);
  }

  state.order = list;
  if (keepCurrentIdx >= 0) {
    const pos = list.indexOf(keepCurrentIdx);
    state.cursor = pos >= 0 ? pos : 0;
  } else {
    state.cursor = Math.min(state.cursor, Math.max(0, list.length - 1));
  }

  dom.modeBtns.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
}

function updateStatsUI() {
  const total = state.questions.length;
  const entries = Object.values(state.history);
  const answeredCount = entries.length;
  const correctCount = entries.filter((r) => r.correct).length;
  const wrongCount = answeredCount - correctCount;

  dom.bankNameBadge.textContent = `${state.bankName} · ${total} 题`;
  const currentPos = state.order.length ? state.cursor + 1 : 0;
  dom.statProgress.textContent = `${currentPos} / ${state.order.length}`;
  dom.statAccuracy.textContent =
    answeredCount > 0 ? `${Math.round((correctCount / answeredCount) * 100)}%` : '--%';
  dom.statStreak.textContent = String(state.streak);
  dom.wrongCountBadge.textContent = String(wrongCount);
}

function highlightLegend(activeKey) {
  dom.legendItems.forEach((el) => {
    el.classList.toggle('active', el.dataset.legend === activeKey);
  });
}

function setConfirmBarProgress(progress) {
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  dom.optionCards.forEach((card) => {
    const fill = card.querySelector('.confirm-bar-fill');
    if (!fill) return;
    if (card.dataset.option === state.selectedOption && state.phase === 'answering') {
      fill.style.width = `${pct}%`;
    } else {
      fill.style.width = '0%';
    }
  });

  if (progress > 0.05 && state.selectedOption) {
    highlightLegend('fist');
    dom.confirmBtnText.textContent = `握拳确认 ${state.selectedOption} (${pct}%)`;
  } else if (state.selectedOption && state.phase === 'answering') {
    highlightLegend(state.selectedOption);
    dom.confirmBtnText.textContent = `握拳 / 确认选 ${state.selectedOption}`;
  } else {
    dom.confirmBtnText.textContent = '握拳 / 确认答案';
  }
}

function setNextBarProgress(progress) {
  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  dom.nextProgressBg.style.width = `${pct}%`;
  if (progress > 0.05) {
    highlightLegend('next');
    dom.nextBtnText.textContent = `🖐 张掌切下一题 (${pct}%)`;
  } else {
    dom.nextBtnText.textContent = '🖐 张掌 / 下一题';
  }
}

function renderQuestion({ fromGesture = false } = {}) {
  clearTimeout(state.autoNextTimer);
  state.phase = 'answering';
  state.selectedOption = null;
  state.revealedAt = 0;
  tracker?.resetForNewQuestion({ fromGesture });

  updateStatsUI();
  highlightLegend(null);
  setConfirmBarProgress(0);
  setNextBarProgress(0);

  const qIdx = getCurrentQuestionIndex();
  const q = getCurrentQuestion();

  if (!q) {
    dom.loadingBank.classList.add('hidden');
    dom.qImage.classList.add('hidden');
    dom.emptyWrongState.classList.remove('hidden');
    dom.optionsGrid.classList.add('hidden');
    dom.explanationCard.classList.add('hidden');
    dom.btnConfirm.disabled = true;
    dom.btnNextMain.classList.add('hidden');
    dom.qNumber.textContent = '#---';
    dom.qPrompt.textContent = '暂无题目';
    return;
  }

  dom.loadingBank.classList.add('hidden');
  dom.emptyWrongState.classList.add('hidden');
  dom.optionsGrid.classList.remove('hidden');

  const displayNum = q.source_question_number ?? qIdx + 1;
  dom.qNumber.textContent = `#${String(displayNum).padStart(3, '0')}`;
  dom.qPrompt.textContent = q.question || '请观察题图，选择最符合规律的一项。';

  if (q.images && q.images.length > 0) {
    dom.qImage.src = q.images[0];
    dom.qImage.classList.remove('hidden');
  } else {
    dom.qImage.classList.add('hidden');
  }

  LETTERS.forEach((letter) => {
    const textEl = document.getElementById(`opt-text-${letter}`);
    if (textEl) {
      textEl.textContent = q[letter] || '见题图';
    }
  });

  dom.optionCards.forEach((card) => {
    card.disabled = false;
    card.classList.remove('is-selected', 'is-correct', 'is-wrong');
    const tag = card.querySelector('.option-status-tag');
    if (tag) tag.textContent = '';
  });

  dom.btnConfirm.classList.remove('hidden');
  dom.btnConfirm.disabled = true;
  dom.confirmBtnText.textContent = '握拳 / 确认答案';
  dom.btnNextMain.classList.add('hidden');
  dom.explanationCard.classList.add('hidden');
  dom.actionHint.innerHTML =
    '伸出 <strong>1 / 2 / 3 / 4</strong> 指预选选项，<strong>握拳 ✊</strong> 锁定答案（也支持点击或键盘 1-4 / Enter）';
}

function selectOption(letter, { playAudio = true } = {}) {
  if (state.phase !== 'answering') return;
  if (!LETTERS.includes(letter)) return;
  if (!getCurrentQuestion()) return;

  const changed = state.selectedOption !== letter;
  state.selectedOption = letter;

  dom.optionCards.forEach((card) => {
    const isThis = card.dataset.option === letter;
    card.classList.toggle('is-selected', isThis);
    const tag = card.querySelector('.option-status-tag');
    if (tag) {
      tag.textContent = isThis ? '✊ 握拳确认' : '';
    }
  });

  dom.btnConfirm.disabled = false;
  dom.confirmBtnText.textContent = `握拳 / 确认选 ${letter}`;
  dom.actionHint.innerHTML = `已预选 <strong>${letter}</strong> · <strong>握拳保持 0.5 秒</strong> 或按 <strong>Enter</strong> 确认提交`;
  highlightLegend(letter);

  if (changed && playAudio) {
    sound.playSelect(LETTERS.indexOf(letter));
  }
}

function confirmAnswer() {
  if (state.phase !== 'answering' || !state.selectedOption) return;
  const qIdx = getCurrentQuestionIndex();
  const q = getCurrentQuestion();
  if (!q) return;

  const chosen = state.selectedOption;
  const correctAnswer = String(q.answer || '').trim().toUpperCase();
  const isCorrect = chosen === correctAnswer;

  state.phase = 'revealed';
  state.revealedAt = Math.round(performance.now());
  setConfirmBarProgress(0);

  state.history[qIdx] = { chosen, correct: isCorrect };
  state.streak = isCorrect ? state.streak + 1 : 0;
  saveProgress();
  updateStatsUI();

  // Style options
  dom.optionCards.forEach((card) => {
    const opt = card.dataset.option;
    card.disabled = true;
    card.classList.remove('is-selected');
    const tag = card.querySelector('.option-status-tag');

    if (opt === correctAnswer) {
      card.classList.add('is-correct');
      if (tag) tag.textContent = '✓ 正确答案';
    } else if (opt === chosen && !isCorrect) {
      card.classList.add('is-wrong');
      if (tag) tag.textContent = '✕ 你的选择';
    } else {
      if (tag) tag.textContent = '';
    }
  });

  // Show explanation
  dom.expVerdict.textContent = isCorrect
    ? state.streak >= 3
      ? `回答正确 · ${state.streak} 连胜！`
      : '回答正确'
    : `回答错误 · 你选了 ${chosen}`;
  dom.expVerdict.className = `exp-verdict ${isCorrect ? 'correct' : 'wrong'}`;
  dom.expAnswerBadge.textContent = `正确答案：${correctAnswer}`;
  dom.expBody.textContent = q.explanation || '暂无文字解析。';

  dom.expImages.innerHTML = '';
  if (Array.isArray(q.explanation_images) && q.explanation_images.length > 0) {
    q.explanation_images.forEach((src) => {
      const img = document.createElement('img');
      img.src = src;
      img.alt = '解析配图';
      dom.expImages.appendChild(img);
    });
  }

  dom.explanationCard.classList.remove('hidden');
  dom.btnConfirm.classList.add('hidden');
  dom.btnNextMain.classList.remove('hidden');
  dom.actionHint.innerHTML =
    '<strong>张开五指 🖐</strong> 或 <strong>挥手 👋</strong> 进入下一题（也可按 Space / Enter）';
  highlightLegend('next');

  if (isCorrect) {
    sound.playCorrect(state.streak);
    if (state.autoNextOnCorrect) {
      dom.actionHint.innerHTML = '回答正确！<strong>1.8 秒后自动切下一题…</strong>';
      state.autoNextTimer = setTimeout(() => {
        if (state.phase === 'revealed') {
          goNext();
        }
      }, 1800);
    }
  } else {
    sound.playWrong();
  }
}

function goNext({ fromGesture = false } = {}) {
  if (!state.order.length) return;
  sound.playNext();
  if (state.mode === 'wrong') {
    // Refresh wrong list in case current question was answered correctly
    const currentQ = getCurrentQuestionIndex();
    buildOrder('wrong');
    if (!state.order.length) {
      renderQuestion({ fromGesture });
      return;
    }
    const nextPos = state.order.findIndex((idx) => idx > currentQ);
    state.cursor = nextPos >= 0 ? nextPos : 0;
  } else {
    state.cursor = (state.cursor + 1) % state.order.length;
  }
  saveProgress();
  renderQuestion({ fromGesture });
}

function goPrev() {
  if (!state.order.length) return;
  sound.playNext();
  state.cursor = (state.cursor - 1 + state.order.length) % state.order.length;
  saveProgress();
  renderQuestion();
}

// Drawer
function renderDrawer() {
  const total = state.questions.length;
  const answered = Object.keys(state.history).length;
  dom.drawerSummary.textContent = `已答 ${answered} / ${total} 题`;

  const currentIdx = getCurrentQuestionIndex();
  const frag = document.createDocumentFragment();

  for (let i = 0; i < total; i++) {
    const rec = state.history[i];
    if (state.drawerFilter === 'unanswered' && rec) continue;
    if (state.drawerFilter === 'wrong' && (!rec || rec.correct)) continue;
    if (state.drawerFilter === 'correct' && (!rec || !rec.correct)) continue;

    const btn = document.createElement('button');
    btn.className = 'q-cell';
    if (i === currentIdx) btn.classList.add('current');
    if (rec) btn.classList.add(rec.correct ? 'correct' : 'wrong');
    btn.textContent = String(i + 1);
    btn.addEventListener('click', () => {
      if (state.mode === 'wrong' && (!rec || rec.correct)) {
        buildOrder('sequential', i);
      } else {
        const pos = state.order.indexOf(i);
        if (pos >= 0) {
          state.cursor = pos;
        } else {
          buildOrder('sequential', i);
        }
      }
      saveProgress();
      renderQuestion();
      closeDrawer();
    });
    frag.appendChild(btn);
  }

  dom.drawerGrid.innerHTML = '';
  if (!frag.childNodes.length) {
    dom.drawerGrid.innerHTML =
      '<p style="grid-column:1/-1;color:var(--text-muted);font-size:13px;text-align:center;padding:24px 0;">当前筛选下暂无题目</p>';
  } else {
    dom.drawerGrid.appendChild(frag);
  }
}

function openDrawer() {
  renderDrawer();
  dom.drawerBackdrop.classList.remove('hidden');
  dom.questionDrawer.classList.remove('hidden');
}

function closeDrawer() {
  dom.drawerBackdrop.classList.add('hidden');
  dom.questionDrawer.classList.add('hidden');
}

// Camera / MediaPipe Setup
function initTracker() {
  tracker = new QuizHandTracker({
    videoEl: dom.cameraVideo,
    canvasEl: dom.skeletonCanvas,
    getQuizState: () => ({
      phase: state.phase,
      selectedOption: state.selectedOption,
      revealedAt: state.revealedAt,
    }),
    onSelectOption: (letter) => selectOption(letter, { playAudio: true }),
    onConfirmProgress: (prog) => setConfirmBarProgress(prog),
    onConfirmAnswer: () => confirmAnswer(),
    onNextProgress: (prog) => setNextBarProgress(prog),
    onNextQuestion: () => goNext({ fromGesture: true }),
    onStatus: (level, msg) => {
      dom.cameraStatusMsg.textContent = msg;
      dom.cameraStatusPill.className = `status-pill ${level}`;
      dom.cameraStatusPill.textContent =
        level === 'live'
          ? '识别中'
          : level === 'loading'
            ? '启动中'
            : level === 'error'
              ? '异常'
              : '未开启';

      const isLive = level === 'live' || level === 'loading';
      dom.btnCameraToggle.classList.toggle('is-live', isLive);
      dom.cameraBtnLabel.textContent = isLive ? '关闭手势' : '开启手势';
      dom.cameraCard?.classList.toggle('pip-active', isLive);
      dom.btnHideCamBox?.classList.toggle('hidden', !isLive);
      if (!isLive) {
        setCameraStealth(false);
        dom.cameraCard?.classList.remove('is-floating');
        if (dom.cameraCard) {
          dom.cameraCard.style.left = '';
          dom.cameraCard.style.top = '';
          dom.cameraCard.style.right = '';
          dom.cameraCard.style.bottom = '';
        }
        dom.cameraPlaceholder.classList.remove('hidden');
      }
    },
    onTelemetry: (text, kind = 'idle') => {
      dom.telemetryPill.textContent = text;
      dom.telemetryPill.className = `telemetry-pill ${kind}`;
      if (dom.hiddenCamTelemetry) {
        dom.hiddenCamTelemetry.textContent = text;
      }
    },
    onProgress: ({ visible, percent, stage, detail }) => {
      dom.modelProgress.classList.toggle('hidden', !visible);
      if (visible) {
        if (stage) dom.modelProgressStage.textContent = stage;
        if (typeof percent === 'number') dom.modelProgressBar.style.width = `${percent}%`;
        if (detail) dom.modelProgressDetail.textContent = detail;
      }
    },
  });
}

async function toggleCamera() {
  if (!tracker) initTracker();
  if (tracker.running) {
    tracker.stop();
    dom.cameraPlaceholder.classList.remove('hidden');
    return;
  }
  try {
    await tracker.start(() => {
      dom.cameraPlaceholder.classList.add('hidden');
    });
  } catch {
    dom.cameraPlaceholder.classList.remove('hidden');
  }
}

// Load Question Bank
function applyQuestionBank(data, fallbackName = '自定义题库') {
  if (!Array.isArray(data) || data.length === 0) {
    throw new Error('题库 JSON 必须是非空数组');
  }
  state.questions = data;
  state.bankName = data[0]?.bank_name || fallbackName;
  buildOrder('sequential');
  renderQuestion();
}

async function loadDefaultBank() {
  try {
    dom.loadingBankText.textContent = '正在加载图形推理题库…';
    const baseUrl = new URL('./', document.baseURI).href;
    const res = await fetch(`${baseUrl}data/questions.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    applyQuestionBank(data, '图形推理');
  } catch (err) {
    dom.loadingBankText.textContent = `题库加载失败：${err.message}，可点击右上角「导入」加载本地 JSON`;
  }
}

// Event Bindings
function bindEvents() {
  dom.optionCards.forEach((card) => {
    card.addEventListener('click', () => {
      const opt = card.dataset.option;
      if (state.phase === 'answering') {
        if (state.selectedOption === opt) {
          confirmAnswer();
        } else {
          selectOption(opt, { playAudio: true });
        }
      }
    });
  });

  dom.btnConfirm.addEventListener('click', () => confirmAnswer());
  dom.btnNextMain.addEventListener('click', () => goNext());
  dom.btnPrev.addEventListener('click', () => goPrev());
  dom.btnSkip.addEventListener('click', () => goNext());

  dom.btnCameraToggle.addEventListener('click', toggleCamera);
  dom.btnStartCamCard.addEventListener('click', toggleCamera);
  dom.btnHideCamBox?.addEventListener('click', (e) => {
    e.stopPropagation();
    setCameraStealth(true);
  });
  dom.btnShowCamBox?.addEventListener('click', () => {
    setCameraStealth(false);
  });
  dom.btnPipClose?.addEventListener('click', (e) => {
    e.stopPropagation();
    if (tracker?.running) toggleCamera();
  });

  // Free-drag camera card anywhere on screen (mobile & desktop when camera is active)
  if (dom.cameraCard) {
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origLeft = 0;
    let origTop = 0;

    dom.cameraCard.addEventListener('pointerdown', (e) => {
      if (!dom.cameraCard.classList.contains('pip-active') || cameraStealth) return;
      if (e.target.closest('button')) return;
      // On desktop, drag via header or video area; on mobile, drag anywhere on the PiP card
      if (window.innerWidth > 980 && !e.target.closest('#pip-drag-handle') && !e.target.closest('.camera-viewport')) {
        return;
      }

      dragging = true;
      const rect = dom.cameraCard.getBoundingClientRect();
      startX = e.clientX;
      startY = e.clientY;
      origLeft = rect.left;
      origTop = rect.top;

      if (window.innerWidth > 980) {
        dom.cameraCard.classList.add('is-floating');
      }
      dom.cameraCard.classList.add('is-dragging');
      dom.cameraCard.style.right = 'auto';
      dom.cameraCard.style.bottom = 'auto';
      dom.cameraCard.style.left = `${origLeft}px`;
      dom.cameraCard.style.top = `${origTop}px`;
      dom.cameraCard.setPointerCapture?.(e.pointerId);
    });

    dom.cameraCard.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rect = dom.cameraCard.getBoundingClientRect();
      const pad = 8;
      const nextLeft = Math.max(
        pad,
        Math.min(window.innerWidth - rect.width - pad, origLeft + (e.clientX - startX))
      );
      const nextTop = Math.max(
        pad,
        Math.min(window.innerHeight - rect.height - pad, origTop + (e.clientY - startY))
      );
      dom.cameraCard.style.left = `${nextLeft}px`;
      dom.cameraCard.style.top = `${nextTop}px`;
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      dom.cameraCard.classList.remove('is-dragging');
    };
    dom.cameraCard.addEventListener('pointerup', endDrag);
    dom.cameraCard.addEventListener('pointercancel', endDrag);
  }

  // Mobile bottom sheet controls
  const openMobileSheet = () => {
    dom.mobileSheetBackdrop?.classList.remove('hidden');
    dom.mobileSheet?.classList.remove('hidden');
  };
  const closeMobileSheet = () => {
    dom.mobileSheetBackdrop?.classList.add('hidden');
    dom.mobileSheet?.classList.add('hidden');
  };

  dom.btnMobileSheet?.addEventListener('click', openMobileSheet);
  dom.btnCloseSheet?.addEventListener('click', closeMobileSheet);
  dom.mobileSheetBackdrop?.addEventListener('click', closeMobileSheet);
  dom.btnSheetDrawer?.addEventListener('click', () => {
    closeMobileSheet();
    openDrawer();
  });

  const syncMuteUI = (muted) => {
    dom.muteLabel.textContent = muted ? '已静音' : '音效开';
    if (dom.btnSheetMute) dom.btnSheetMute.textContent = muted ? '已静音' : '音效开';
  };

  dom.btnMute.addEventListener('click', () => syncMuteUI(sound.toggleMute()));
  dom.btnSheetMute?.addEventListener('click', () => syncMuteUI(sound.toggleMute()));

  const syncAutoNext = (val) => {
    state.autoNextOnCorrect = Boolean(val);
    dom.toggleAutoNext.checked = state.autoNextOnCorrect;
    if (dom.toggleAutoNextMobile) dom.toggleAutoNextMobile.checked = state.autoNextOnCorrect;
    saveProgress();
  };

  syncAutoNext(state.autoNextOnCorrect);
  dom.toggleAutoNext.addEventListener('change', (e) => syncAutoNext(e.target.checked));
  dom.toggleAutoNextMobile?.addEventListener('change', (e) => syncAutoNext(e.target.checked));

  const handleReset = () => {
    if (!confirm('确定清空所有刷题记录、正确率与错题本吗？')) return;
    state.history = {};
    state.streak = 0;
    state.cursor = 0;
    saveProgress();
    buildOrder('sequential');
    renderQuestion();
    closeMobileSheet();
  };

  dom.btnResetProgress.addEventListener('click', handleReset);
  dom.btnResetProgressMobile?.addEventListener('click', handleReset);

  dom.modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode;
      buildOrder(mode);
      renderQuestion();
      closeMobileSheet();
    });
  });

  dom.btnBackSeq.addEventListener('click', () => {
    buildOrder('sequential');
    renderQuestion();
  });

  dom.btnDrawer.addEventListener('click', openDrawer);
  dom.btnCloseDrawer.addEventListener('click', closeDrawer);
  dom.drawerBackdrop.addEventListener('click', closeDrawer);

  dom.filterChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      state.drawerFilter = chip.dataset.filter;
      dom.filterChips.forEach((c) => c.classList.toggle('active', c === chip));
      renderDrawer();
    });
  });

  // Import custom JSON bank (desktop + mobile)
  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      state.history = {};
      state.streak = 0;
      state.cursor = 0;
      saveProgress();
      applyQuestionBank(parsed, file.name.replace(/\.json$/i, ''));
      closeMobileSheet();
    } catch (err) {
      alert(`导入失败：${err.message}`);
    } finally {
      e.target.value = '';
    }
  };
  dom.inputImportJson.addEventListener('change', handleImportFile);
  dom.inputImportJsonMobile?.addEventListener('change', handleImportFile);

  // Lightbox zoom
  dom.diagramStage.addEventListener('click', () => {
    if (dom.qImage.classList.contains('hidden') || !dom.qImage.src) return;
    dom.lightboxImg.src = dom.qImage.src;
    dom.lightbox.classList.remove('hidden');
  });

  dom.lightbox.addEventListener('click', () => {
    dom.lightbox.classList.add('hidden');
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    if (e.key === 'Escape') {
      dom.lightbox.classList.add('hidden');
      closeDrawer();
      return;
    }

    const key = e.key.toUpperCase();
    if (state.phase === 'answering') {
      if (key === '1' || key === 'A') selectOption('A');
      else if (key === '2' || key === 'B') selectOption('B');
      else if (key === '3' || key === 'C') selectOption('C');
      else if (key === '4' || key === 'D') selectOption('D');
      else if (e.key === 'Enter' || e.key === ' ') {
        if (state.selectedOption) {
          e.preventDefault();
          confirmAnswer();
        }
      }
    } else if (state.phase === 'revealed') {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        goNext();
      }
    }

    if (e.key === 'ArrowRight') goNext();
    if (e.key === 'ArrowLeft') goPrev();
  });
}

// Bootstrap
loadSavedProgress();
bindEvents();
initTracker();
loadDefaultBank();
