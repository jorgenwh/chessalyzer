// Shows the "Analyze game" button under the chess.com board, and shows the
// analysis page in a small window on top of chess.com. page.js tells this script
// when a game ends and when the finished game is no longer on the board.
(() => {
  const TAG = 'chessalyzer';
  const REPOSITION_MS = 300;
  const MAX_SAVED_GAMES = 30;
  const EXTENSION_ORIGIN = new URL(chrome.runtime.getURL('')).origin;
  const BAR_HEIGHT = 36; // the title bar of the analysis window, in px
  const MIN_VISIBLE = 120; // the part of the window that always stays in the viewport, in px

  const CARD_STYLE = `
    :host { all: initial; }
    .card {
      position: fixed;
      z-index: 2147483646;
      transform: translate(-50%, -50%);
      display: flex;
      align-items: center;
      gap: 2px;
      padding: 5px;
      background: #262522;
      border: 1px solid #4b4845;
      border-radius: 10px;
      box-shadow: 0 6px 24px rgba(0, 0, 0, 0.55);
      font: 700 15px/1 system-ui, sans-serif;
      animation: appear 0.25s ease-out;
    }
    @keyframes appear {
      from { opacity: 0; transform: translate(-50%, -20%); }
    }
    button { font: inherit; cursor: pointer; border: 0; }
    .analyze {
      padding: 10px 22px;
      border-radius: 7px;
      background: #81b64c;
      color: #fff;
      box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.2);
      white-space: nowrap;
    }
    .analyze:hover { background: #95c95f; }
    .close {
      padding: 6px 8px;
      background: none;
      color: #9e9b98;
      font-size: 18px;
    }
    .close:hover { color: #fff; }
  `;

  // The frame is 500px wider than its height: the board is a square, and the
  // evaluation bar and the side panel are next to it.
  const WINDOW_STYLE = `
    :host { all: initial; }
    .window {
      --frame-height: clamp(340px, 77.5vh, 775px);
      position: fixed;
      z-index: 2147483647;
      display: flex;
      flex-direction: column;
      width: min(calc(var(--frame-height) + 500px), calc(100vw - 16px));
      height: min(calc(var(--frame-height) + ${BAR_HEIGHT}px), calc(100vh - 16px));
      overflow: hidden;
      background: #161512;
      border: 1px solid #5c5853;
      border-radius: 10px;
      box-shadow: 0 16px 56px rgba(0, 0, 0, 0.75);
      animation: appear 0.18s ease-out;
    }
    @keyframes appear {
      from { opacity: 0; transform: scale(0.97); }
    }
    .bar {
      flex: none;
      display: flex;
      align-items: center;
      height: ${BAR_HEIGHT}px;
      padding: 0 5px 0 12px;
      background: #312e2b;
      color: #dedcd9;
      font: 700 13px/1 system-ui, sans-serif;
      cursor: move;
      user-select: none;
      touch-action: none;
    }
    .title { flex: 1; }
    .close {
      width: 30px;
      height: 26px;
      padding: 0;
      border: 0;
      border-radius: 6px;
      background: #55514c;
      color: #fff;
      font: 700 19px/1 system-ui, sans-serif;
      cursor: pointer;
    }
    .close:hover { background: #c5302c; }
    iframe {
      flex: 1;
      min-height: 0;
      width: 100%;
      border: 0;
      background: #161512;
    }
  `;

  let card = null; // the button under the board: { host, box, timer }
  let analysis = null; // the analysis window: { host, box, frame }. It stays loaded while it is hidden
  let waitingForGame = false; // true after a click on the button, until page.js sends the game

  // ---------- The button under the board ----------

  function showCard() {
    if (card || isAnalysisVisible()) return;
    const host = document.createElement('div');
    host.id = 'chessalyzer-overlay';
    const root = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CARD_STYLE;

    const box = document.createElement('div');
    box.className = 'card';

    const analyze = document.createElement('button');
    analyze.className = 'analyze';
    analyze.textContent = 'Analyze game';
    analyze.addEventListener('click', () => {
      if (!isAlive()) return;
      if (analysis) return showAnalysis();
      waitingForGame = true;
      window.postMessage({ source: TAG, type: 'request-game' }, location.origin);
    });

    const close = document.createElement('button');
    close.className = 'close';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', removeAll);

    box.append(analyze, close);
    root.append(style, box);
    document.documentElement.append(host);

    // The board moves when the window or the chess.com layout changes.
    card = { host, box, timer: setInterval(placeCard, REPOSITION_MS) };
    placeCard();
    window.addEventListener('resize', placeCard);
  }

  function hideCard() {
    if (!card) return;
    clearInterval(card.timer);
    window.removeEventListener('resize', placeCard);
    card.host.remove();
    card = null;
  }

  // Puts the card under the board: in the middle of the player row that is
  // below the board. Without a board, the card goes to the bottom right corner.
  function placeCard() {
    if (!card) return;
    const halfWidth = card.box.offsetWidth / 2;
    const halfHeight = card.box.offsetHeight / 2;
    let x = innerWidth - halfWidth - 16;
    let y = innerHeight - halfHeight - 16;

    const board = document.querySelector('wc-chess-board')?.getBoundingClientRect();
    if (board?.width) {
      const row = document.querySelector('#board-layout-player-bottom')?.getBoundingClientRect();
      const rowIsUnderBoard = row?.height && row.top >= board.bottom - 2;
      x = board.left + board.width / 2;
      y = rowIsUnderBoard ? row.top + row.height / 2 : board.bottom + halfHeight + 8;
    }

    card.box.style.left = `${Math.min(x, innerWidth - halfWidth - 8)}px`;
    card.box.style.top = `${Math.min(y, innerHeight - halfHeight - 8)}px`;
  }

  // ---------- The analysis window ----------

  function openAnalysis(id) {
    const host = document.createElement('div');
    host.id = 'chessalyzer-analysis';
    const root = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = WINDOW_STYLE;

    const box = document.createElement('div');
    box.className = 'window';

    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.title = 'Drag to move';
    bar.addEventListener('pointerdown', startDrag);

    const title = document.createElement('span');
    title.className = 'title';
    title.textContent = 'Chessalyzer';

    const close = document.createElement('button');
    close.className = 'close';
    close.textContent = '×';
    close.title = 'Close (Esc)';
    close.setAttribute('aria-label', 'Close');
    close.addEventListener('click', hideAnalysis);

    const frame = document.createElement('iframe');
    frame.title = 'Chessalyzer analysis';
    frame.src = chrome.runtime.getURL(`analysis/analysis.html?id=${id}`);
    frame.addEventListener('load', () => frame.focus());

    bar.append(title, close);
    box.append(bar, frame);
    root.append(style, box);
    document.documentElement.append(host);
    analysis = { host, box, frame };
    window.addEventListener('resize', keepWindowInView);

    // The window starts in the middle of the page.
    moveWindow((innerWidth - box.offsetWidth) / 2, (innerHeight - box.offsetHeight) / 2);
    showAnalysis();
  }

  function isAnalysisVisible() {
    return Boolean(analysis) && analysis.host.style.display !== 'none';
  }

  function showAnalysis() {
    hideCard();
    analysis.host.style.display = '';
    keepWindowInView();
    analysis.frame.focus();
  }

  // Hides the analysis window but keeps it loaded, and shows the button again.
  function hideAnalysis() {
    if (!isAnalysisVisible()) return;
    analysis.host.style.display = 'none';
    showCard();
  }

  // Puts the top left corner of the window at x, y. A part of the title bar
  // always stays in the viewport, so that the user can move the window back.
  function moveWindow(x, y) {
    const { box } = analysis;
    const maxX = innerWidth - MIN_VISIBLE;
    const maxY = innerHeight - BAR_HEIGHT;
    box.style.left = `${Math.round(Math.max(MIN_VISIBLE - box.offsetWidth, Math.min(x, maxX)))}px`;
    box.style.top = `${Math.round(Math.max(0, Math.min(y, maxY)))}px`;
  }

  function keepWindowInView() {
    if (!isAnalysisVisible()) return;
    moveWindow(analysis.box.offsetLeft, analysis.box.offsetTop);
  }

  // The user drags the title bar to move the window.
  function startDrag(event) {
    if (event.button !== 0 || event.target.closest('button')) return;
    const bar = event.currentTarget;
    const offsetX = event.clientX - analysis.box.offsetLeft;
    const offsetY = event.clientY - analysis.box.offsetTop;

    // With the capture, the bar gets the pointer events also when the pointer is over the frame.
    bar.setPointerCapture(event.pointerId);
    const onMove = (move) => moveWindow(move.clientX - offsetX, move.clientY - offsetY);
    const onEnd = () => {
      bar.removeEventListener('pointermove', onMove);
      bar.removeEventListener('pointerup', onEnd);
      bar.removeEventListener('pointercancel', onEnd);
      analysis?.frame.focus(); // the keys go to the analysis again
    };
    bar.addEventListener('pointermove', onMove);
    bar.addEventListener('pointerup', onEnd);
    bar.addEventListener('pointercancel', onEnd);
  }

  function removeAll() {
    waitingForGame = false;
    hideCard();
    window.removeEventListener('resize', keepWindowInView);
    analysis?.host.remove();
    analysis = null;
  }

  // Saves the game for the analysis page. Returns the id of the saved game.
  async function saveGame(pgn, flipped) {
    const id = crypto.randomUUID();
    await chrome.storage.local.set({ [`game:${id}`]: { pgn, flipped, savedAt: Date.now() } });

    const all = await chrome.storage.local.get(null);
    const oldKeys = Object.entries(all)
      .filter(([key]) => key.startsWith('game:'))
      .sort(([, a], [, b]) => b.savedAt - a.savedAt)
      .slice(MAX_SAVED_GAMES)
      .map(([key]) => key);
    if (oldKeys.length) await chrome.storage.local.remove(oldKeys);
    return id;
  }

  // ---------- Messages ----------

  // After a reload of the extension, this copy of the script cannot use the
  // extension. It then removes its elements and stops.
  function isAlive() {
    if (chrome.runtime?.id) return true;
    removeAll();
    window.removeEventListener('message', onMessage);
    return false;
  }

  async function onMessage(event) {
    if (!isAlive()) return;

    // The analysis page asks to be closed (the Escape key).
    if (analysis && event.source === analysis.frame.contentWindow) {
      const fromExtension = event.origin === EXTENSION_ORIGIN && event.data?.source === TAG;
      if (fromExtension && event.data.type === 'close') hideAnalysis();
      return;
    }

    if (event.source !== window || event.data?.source !== TAG) return;
    const { type, pgn, flipped } = event.data;
    if (type === 'show') {
      showCard();
    } else if (type === 'hide') {
      removeAll();
    } else if (type === 'game' && waitingForGame && typeof pgn === 'string') {
      waitingForGame = false;
      const id = await saveGame(pgn, Boolean(flipped)).catch(() => null);
      if (id && card) openAnalysis(id);
    }
  }

  window.addEventListener('message', onMessage);
})();
