import { Chess } from '../vendor/chess.js';
import { Chessground } from '../vendor/chessground/chessground.min.js';
import { classify, moveLoss, scoreOf, winChance } from './classify.js';
import { Engine, ENGINE_NAME } from './engine.js';
import { GRADES, badgeSvg, squareBadgeSvg } from './grades.js';
import { estimateRating, gameAccuracy, whiteWinPercent } from './rating.js';

const DEPTH = 16; // search depth for each position
const LINE_COUNT = 3; // the best move and the two next best moves
const PV_LENGTH = 8; // moves shown for each engine line
const MIN_MOVES_FOR_RATING = 5; // no rating estimate for a player with fewer moves
const HOST_ORIGIN = 'https://www.chess.com'; // the page that shows this page in a frame
const GRAPH_GRADES = new Set(['brilliant', 'great', 'mistake', 'miss', 'blunder']);

// The arrows of the engine moves, as on lichess. The best move has a blue arrow.
// Each other move has a grey arrow, which is thinner if the move gives a smaller
// win chance. A move that loses much more than the best move has no arrow.
const BEST_ARROW = 'paleBlue'; // a brush of the board: blue, width 15
const OTHER_ARROW = 'paleGrey';
const OTHER_ARROW_WIDTH = 12; // for a move that is as good as the best move
const WIDTH_LOSS = 50; // the width goes down by 1 for each 2% of win chance
const MAX_ARROW_SHIFT = 0.2; // no arrow for a move that loses this much win chance (0 to 1)

const PROMOTION_PIECES = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' };

const movesEl = document.getElementById('moves');
const evalBarEl = document.getElementById('eval-bar');
const evalFillEl = document.getElementById('eval-fill');
const evalLabelEl = document.getElementById('eval-label');
const graphPositionEl = document.getElementById('graph-position');
const graphTipEl = document.getElementById('graph-tip');
const engineNameEl = document.getElementById('engine-name');
const engineProgressEl = document.getElementById('engine-progress');
const engineLinesEl = document.getElementById('engine-lines');
const verdictEl = document.getElementById('verdict');
const promotionEl = document.getElementById('promotion');

// A node is one position: { fen, move, parent, result, grade, button }.
// move is the chess.js move that gave the position, result is the engine result,
// grade is the grade of the move, and button is the button of the move in the move list.
let mainline = []; // the positions of the game, from the start position
let variation = null; // the moves that the user played on the board: { start, nodes }. They start at mainline[start]
let cursor = { main: 0, extra: 0 }; // the shown position: mainline[main], then `extra` moves of the variation
let flipped = false;
let listedRatings = { white: null, black: null }; // the ratings of the players in the game data
let ratingsShown = false;
let moveRows = []; // the rows of the move list, two moves of the game in each row
let variationEl = null;
let ground = null; // the board
let searchers = []; // one for each engine: { engine, node, startedAt, wake }
let hoveredLine = -1; // the engine line under the pointer, or -1
let graphHover = null; // the position under the pointer on the graph

const embedded = window.parent !== window; // true if chess.com shows this page in a frame

warnIfStale();
init();

async function init() {
  bindControls();
  window.focus();

  const id = new URLSearchParams(location.search).get('id');
  const key = `game:${id}`;
  const saved = (await chrome.storage.local.get(key))[key];
  if (!saved) return showError('Game not found.');

  const chess = new Chess();
  try {
    chess.loadPgn(saved.pgn);
  } catch (error) {
    return showError(`Could not read the game: ${error.message}`);
  }

  const history = chess.history({ verbose: true });
  mainline = [makeNode(history[0]?.before ?? chess.fen(), null, null)];
  for (const move of history) mainline.push(makeNode(move.after, move, mainline.at(-1)));
  flipped = saved.flipped;

  document.getElementById('app').hidden = false;
  ground = Chessground(document.getElementById('board'), {
    coordinates: true,
    orientation: flipped ? 'black' : 'white',
    animation: { enabled: true, duration: 150 },
    highlight: { lastMove: true, check: true },
    movable: { free: false, showDests: true, events: { after: onBoardMove } },
    premovable: { enabled: false },
    drawable: { enabled: false, visible: true },
  });

  renderGameInfo(chess.getHeaders());
  renderMoveList();
  initGraph();
  startEngines();
  goTo({ main: mainline.length - 1 });
}

function makeNode(fen, move, parent) {
  return { fen, move, parent, result: endOfGameResult(fen), grade: null, button: null };
}

function shownNode() {
  return cursor.extra ? variation.nodes[cursor.extra - 1] : mainline[cursor.main];
}

// The position after the next move of the game or of the variation, if there is one.
function nextNode() {
  return cursor.extra ? variation.nodes[cursor.extra] : mainline[cursor.main + 1];
}

function showError(text) {
  const el = document.getElementById('error');
  el.textContent = text;
  el.hidden = false;
}

// Chrome reads the manifest only when the extension loads, but it reads the other
// files from disk each time. After an update, this page can thus run with an old
// manifest, and then the engine does not start.
async function warnIfStale() {
  const loaded = chrome.runtime.getManifest().version;
  const onDisk = await fetch(chrome.runtime.getURL('manifest.json'))
    .then((response) => response.json())
    .catch(() => null);
  if (!onDisk || onDisk.version === loaded) return;

  const el = document.getElementById('notice');
  el.textContent =
    `Chessalyzer was updated (${loaded} → ${onDisk.version}). ` +
    'Reload it on chrome://extensions, then reload the chess.com tab.';
  el.hidden = false;
}

// Tells the chess.com page to hide the frame that shows this page.
function closePage() {
  if (embedded) window.parent.postMessage({ source: 'chessalyzer', type: 'close' }, HOST_ORIGIN);
}

// ---------- Game info, move list, controls ----------

function renderGameInfo(headers) {
  const rows = ['White', 'Black'].map((color) => {
    const side = color.toLowerCase();
    const elo = Number.parseInt(headers[`${color}Elo`], 10);
    listedRatings[side] = Number.isFinite(elo) ? elo : null;

    const row = el('div', `player ${side}`);
    row.append(
      el('span', 'side'),
      el('span', 'name', headers[color] ?? color),
      el('span', 'listed', listedRatings[side] ? `(${listedRatings[side]})` : ''),
      el('span', 'played-like'),
    );
    return row;
  });
  document.getElementById('players').replaceChildren(...rows);
  const result = document.getElementById('result');
  result.textContent = [headers.Result, headers.Termination].filter(Boolean).join(' · ');
  result.title = result.textContent;
  document.title = `${headers.White ?? 'White'} vs ${headers.Black ?? 'Black'} · Chessalyzer`;
}

function renderMoveList() {
  const nodes = mainline.slice(1);
  nodes.forEach((node, index) => moveButton(node, () => goTo({ main: index + 1 })));

  for (let i = 0; i < nodes.length; i += 2) {
    const row = el('div', (i / 2) % 2 ? 'move-row' : 'move-row alt');
    const buttons = nodes.slice(i, i + 2).map((node) => node.button);
    row.append(el('span', 'move-number', `${i / 2 + 1}.`), ...buttons);
    moveRows.push(row);
  }
  movesEl.append(...moveRows);
}

// Makes the button of a move for the move list: the move and the badge of its grade.
function moveButton(node, onClick) {
  const button = el('button', 'move');
  button.append(el('span', 'san', node.move.san), el('span', 'badge'));
  button.addEventListener('click', onClick);
  node.button = button;
  showGrade(node);
  return button;
}

function showGrade(node) {
  const badge = node.button?.querySelector('.badge');
  if (!badge || !node.grade) return;
  badge.innerHTML = badgeSvg(node.grade);
  badge.dataset.grade = node.grade;
  badge.title = GRADES[node.grade].label;
}

// Shows the moves that the user played, below the row of the game move that they replace.
function renderVariation() {
  variationEl?.remove();
  variationEl = null;
  if (!variation) return;

  variationEl = el('div', 'variation');
  variation.nodes.forEach((node, index) => {
    const [, turn, , , , number] = node.parent.fen.split(' ');
    if (turn === 'w') variationEl.append(el('span', 'move-number', `${number}.`));
    else if (index === 0) variationEl.append(el('span', 'move-number', `${number}…`));
    variationEl.append(moveButton(node, () => goTo({ main: variation.start, extra: index + 1 })));
  });

  const remove = el('button', 'variation-remove', '×');
  remove.title = 'Remove these moves';
  remove.addEventListener('click', removeVariation);
  variationEl.append(remove);

  const row = moveRows[Math.min(Math.floor(variation.start / 2), moveRows.length - 1)];
  if (row) row.after(variationEl);
  else movesEl.append(variationEl);
}

function removeVariation() {
  stopSearches(variation.nodes);
  variation = null;
  renderVariation();
  goTo({ main: cursor.main });
}

function bindControls() {
  const step = (change) =>
    cursor.extra
      ? goTo({ main: cursor.main, extra: cursor.extra + change })
      : goTo({ main: cursor.main + change });

  const actions = {
    first: () => goTo({ main: 0 }),
    prev: () => step(-1),
    next: () => step(1),
    last: () => goTo({ main: mainline.length - 1 }),
    flip: () => {
      flipped = !flipped;
      ground.set({ orientation: flipped ? 'black' : 'white' });
      renderAnalysis();
    },
  };
  for (const [id, action] of Object.entries(actions)) {
    document.getElementById(id).addEventListener('click', action);
  }

  const keys = {
    ArrowLeft: actions.prev,
    ArrowRight: actions.next,
    ArrowUp: actions.first,
    ArrowDown: actions.last,
    Home: actions.first,
    End: actions.last,
    f: actions.flip,
  };
  document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      // Escape closes the promotion choice first, then the page.
      if (ground && !promotionEl.hidden) renderPosition();
      else closePage();
      return;
    }
    const action = keys[event.key];
    if (!action || !ground) return;
    event.preventDefault();
    action();
  });

  // With the pointer on an engine line, the board shows only the arrow of that line.
  const hoverLine = (index) => {
    if (index === hoveredLine) return;
    hoveredLine = index;
    if (ground) renderShapes();
  };
  engineLinesEl.addEventListener('mouseover', (event) => {
    const item = event.target.closest('li');
    hoverLine(item ? [...engineLinesEl.children].indexOf(item) : -1);
  });
  engineLinesEl.addEventListener('mouseleave', () => hoverLine(-1));

  // A click next to the promotion pieces cancels the move.
  promotionEl.addEventListener('click', renderPosition);
}

// Shows a position. target is { main, extra }, see `cursor`.
function goTo({ main, extra = 0 }) {
  main = clamp(main, 0, mainline.length - 1);
  extra = variation?.start === main ? clamp(extra, 0, variation.nodes.length) : 0;
  cursor = { main, extra };
  renderPosition();
  requestSearch();
}

function renderPosition() {
  const node = shownNode();
  const turnColor = whiteToMove(node.fen) ? 'white' : 'black';
  ground.set({
    fen: node.fen,
    turnColor,
    lastMove: node.move ? [node.move.from, node.move.to] : undefined,
    check: Boolean(node.move && /[+#]$/.test(node.move.san)),
    movable: { color: turnColor, dests: legalMoves(node.fen) },
  });
  promotionEl.hidden = true;

  for (const item of [...mainline, ...(variation?.nodes ?? [])]) {
    item.button?.classList.toggle('current', item === node);
  }
  // For a variation, keep the marker at the move where it starts.
  graphPositionEl.value = cursor.main;
  renderGraphLabels();
  renderAnalysis();

  if (node.button) node.button.scrollIntoView({ block: 'nearest' });
  else movesEl.scrollTop = 0;
}

// ---------- Moves on the board ----------

// The legal moves of a position in the form that the board uses: from-square -> to-squares.
function legalMoves(fen) {
  const dests = new Map();
  for (const move of new Chess(fen).moves({ verbose: true })) {
    if (!dests.has(move.from)) dests.set(move.from, []);
    dests.get(move.from).push(move.to);
  }
  return dests;
}

// The user moved a piece on the board.
function onBoardMove(from, to) {
  const piece = new Chess(shownNode().fen).get(from);
  if (piece?.type === 'p' && /[18]/.test(to[1])) askPromotion(from, to, piece.color);
  else playMove(from, to);
}

// Shows the pieces that a pawn can become. A click on a piece plays the move.
function askPromotion(from, to, color) {
  const side = color === 'w' ? 'white' : 'black';
  const buttons = Object.entries(PROMOTION_PIECES).map(([letter, name]) => {
    const button = el('button');
    button.title = name;
    button.append(el('piece', `${name} ${side}`));
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      playMove(from, to, letter);
    });
    return button;
  });
  promotionEl.replaceChildren(...buttons);
  promotionEl.hidden = false;
}

function playMove(from, to, promotion) {
  const parent = shownNode();
  let move;
  try {
    move = new Chess(parent.fen).move({ from, to, promotion });
  } catch {
    return renderPosition(); // not a legal move: put the pieces back
  }

  // The move of the game, or the next move of the variation: only go forward.
  const { main, extra } = cursor;
  const isSame = (node) => node?.move.lan === move.lan;
  if (!extra && isSame(mainline[main + 1])) return goTo({ main: main + 1 });
  if (variation?.start === main && isSame(variation.nodes[extra])) {
    return goTo({ main, extra: extra + 1 });
  }

  // A different move: it starts a new variation, or it replaces the rest of the variation.
  if (extra) {
    stopSearches(variation.nodes.splice(extra));
  } else {
    stopSearches(variation?.nodes ?? []);
    variation = { start: main, nodes: [] };
  }
  variation.nodes.push(makeNode(move.after, move, parent));
  renderVariation();
  goTo({ main, extra: extra + 1 });
}

// ---------- Engine ----------

// Stockfish cannot search a position that has no legal moves, so those get a result here.
function endOfGameResult(fen) {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) {
    const winner = whiteToMove(fen) ? 'black' : 'white';
    return { complete: true, depth: 0, lines: [], end: 'Checkmate', score: { mate: 0, winner } };
  }
  if (chess.isStalemate()) {
    return { complete: true, depth: 0, lines: [], end: 'Stalemate', score: { cp: 0 } };
  }
  return null;
}

// A search to a fixed depth is not faster with more threads. Thus each engine
// has one thread, and some engines search different positions at the same time.
function startEngines() {
  engineNameEl.textContent = `Starting ${ENGINE_NAME}…`;
  const cores = navigator.hardwareConcurrency || 2;
  const count = Math.max(1, Math.min(Math.floor(cores / 2), 6));
  for (let i = 0; i < count; i++) runSearcher();
}

// True if the position has no complete result and no engine searches it.
function isFree(node) {
  return !node.result?.complete && !searchers.some((searcher) => searcher.node === node);
}

// The next position to search. The position on the board comes first, then the two
// positions before it (the grade of the last move needs them), then the game from the start.
function nextJob() {
  const shown = shownNode();
  return [shown, shown.parent, shown.parent?.parent, ...mainline].find(
    (node) => node && isFree(node),
  );
}

// Starts one engine. It searches positions as long as there is a position to search,
// then it waits until requestSearch() wakes it.
async function runSearcher() {
  const searcher = { engine: new Engine(), node: null, startedAt: 0, wake: null };
  try {
    await searcher.engine.start({ multiPv: LINE_COUNT });
  } catch (error) {
    engineNameEl.textContent = `${ENGINE_NAME} did not start: ${error.message}`;
    return;
  }
  searchers.push(searcher);

  for (;;) {
    const node = nextJob();
    if (!node) {
      await new Promise((resolve) => (searcher.wake = resolve));
      searcher.wake = null;
      continue;
    }

    searcher.node = node;
    searcher.startedAt = performance.now();
    node.result = await searcher.engine.analyze(node.fen, DEPTH, (partial) => {
      node.result = partial;
      if (node === shownNode()) renderAnalysis();
    });
    searcher.node = null;
    afterSearch(node);
  }
}

// Makes sure that an engine searches the position on the board.
function requestSearch() {
  if (!nextJob()) return;
  const idle = searchers.filter((searcher) => searcher.wake);
  if (idle.length) {
    idle.forEach((searcher) => searcher.wake());
  } else if (isFree(shownNode())) {
    // All engines are busy: stop the search that started last. That engine then
    // takes the position on the board.
    searchers
      .filter((searcher) => searcher.node)
      .sort((a, b) => b.startedAt - a.startedAt)[0]
      ?.engine.stop();
  }
}

// Stops the searches of positions that are no longer in use.
function stopSearches(nodes) {
  for (const searcher of searchers) {
    if (nodes.includes(searcher.node)) searcher.engine.stop();
  }
}

function afterSearch(node) {
  const shown = shownNode();
  const gradeBefore = shown.grade;
  updateGrades();
  if (node.result.complete && mainline.includes(node)) renderGraph();

  if (node === shown || node === shown.parent || shown.grade !== gradeBefore) renderAnalysis();
  else renderStatus(shown.result);
  renderRatings();
}

// ---------- Move grades ----------

// Gives a grade to each move that has the engine results that the grade needs.
function updateGrades() {
  for (const node of [...mainline, ...(variation?.nodes ?? [])]) {
    if (node.grade || !node.move) continue;
    node.grade = gradeOf(node);
    showGrade(node);
  }
}

function gradeOf(node) {
  const { move, parent } = node;
  if (!parent.result?.complete || !node.result?.complete) return null;

  // The move before this move, for the "miss" grade.
  let previous = null;
  if (parent.move) {
    const before = parent.parent.result;
    if (!before?.complete) return null;
    previous = { move: parent.move, loss: moveLoss(parent.move, before, parent.result) };
  }
  return classify({ move, before: parent.result, after: node.result, previous });
}

// Shows the grade of the move that gave the position on the board, and the best move.
function renderVerdict(node) {
  verdictEl.replaceChildren();
  if (!node.grade) return;

  const badge = el('span', 'badge');
  badge.innerHTML = badgeSvg(node.grade);
  const text = el('span');
  text.append(el('b', '', node.move.san), ` is ${GRADES[node.grade].text}.`);

  const best = sanOf(node.parent.fen, node.parent.result.lines[0].pv[0]);
  if (best && best !== node.move.san) text.append(' Best was ', el('b', '', best), '.');
  verdictEl.append(badge, text);
}

// ---------- Game evaluation ----------

function initGraph() {
  const last = mainline.length - 1;
  if (!last) return;
  document.getElementById('eval-graph').hidden = false;
  document.getElementById('graph-areas').setAttribute('viewBox', `0 0 ${last} 100`);
  graphPositionEl.max = last;
  graphPositionEl.addEventListener('input', () => goTo({ main: graphPositionEl.valueAsNumber }));
  // Clicking the start of the variation does not change the slider value.
  graphPositionEl.addEventListener('click', () => {
    if (cursor.extra) goTo({ main: cursor.main });
  });

  // The center of the slider thumb stays half a thumb width from either end.
  const thumb = parseFloat(getComputedStyle(graphPositionEl).getPropertyValue('--thumb-width'));
  graphPositionEl.addEventListener('pointermove', (event) => {
    const fraction = (event.offsetX - thumb / 2) / (graphPositionEl.clientWidth - thumb);
    const index = clamp(Math.round(last * fraction), 0, last);
    if (index === graphHover) return;
    graphHover = index;
    graphTipEl.hidden = false;
    graphTipEl.style.left = `clamp(80px, ${100 * graphHover / last}%, 100% - 80px)`;
    graphTipEl.textContent = graphLabel(graphHover);
  });
  graphPositionEl.addEventListener('pointerleave', () => {
    graphHover = null;
    graphTipEl.hidden = true;
  });
  renderGraph();
}

function graphLabel(index) {
  const { move, result, grade } = mainline[index];
  const name = move
    ? `${move.before.split(' ')[5]}${move.color === 'w' ? '.' : '…'} ${move.san}`
    : 'Start';
  if (!result?.complete) return `${name} · Pending`;
  const score = result.end ?? formatScore(scoreOf(result), { digits: 2, sign: true });
  const label = GRAPH_GRADES.has(grade) ? ` · ${GRADES[grade].label}` : '';
  return `${name} · ${score}${label}`;
}

function renderGraphLabels() {
  graphPositionEl.setAttribute('aria-valuetext', graphLabel(cursor.main));
  if (graphHover !== null) graphTipEl.textContent = graphLabel(graphHover);
}

function renderGraph() {
  // Searches can finish out of order. Draw each run of known scores separately.
  const last = mainline.length - 1;
  let black = '';
  let white = '';
  let line = '';
  let start;
  const dots = [];
  mainline.forEach(({ result, grade }, i) => {
    if (!result?.complete) return;
    const y = 100 - whiteShare(scoreOf(result));
    if (!line) {
      start = Math.max(0, i - 0.5);
      line = `M${start} ${y}`;
    }
    line += `L${i} ${y}`;
    if (!mainline[i + 1]?.result?.complete) {
      const end = Math.min(last, i + 0.5);
      black += `M${start} 0H${end}V100H${start}Z`;
      white += `${line}H${end}V100H${start}Z`;
      line = '';
    }
    if (GRAPH_GRADES.has(grade)) {
      const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      // Keep the full dot visible even at checkmate and at the last move.
      dot.style.cx = `clamp(4px, ${100 * i / last}%, 100% - 4px)`;
      dot.style.cy = `clamp(4px, ${y}%, 100% - 4px)`;
      dot.setAttribute('r', 3.5);
      dot.setAttribute('fill', GRADES[grade].color);
      dots.push(dot);
    }
  });
  document.getElementById('graph-black').setAttribute('d', black);
  document.getElementById('graph-white').setAttribute('d', white);
  document.getElementById('graph-grades').replaceChildren(...dots);
  renderGraphLabels();
}

// ---------- Analysis of the shown position ----------

// Shows the rating that each player played like. This needs the scores of all positions of the game.
function renderRatings() {
  if (ratingsShown || !mainline.every((node) => node.result?.complete)) return;
  ratingsShown = true;

  const whiteFirst = whiteToMove(mainline[0].fen);
  const accuracy = gameAccuracy(
    mainline.map((node) => scoreOf(node.result)),
    whiteFirst,
  );
  const total = mainline.length - 1;
  const whiteMoves = Math.floor((total + (whiteFirst ? 1 : 0)) / 2);
  const moveCount = { white: whiteMoves, black: total - whiteMoves };

  for (const side of ['white', 'black']) {
    if (moveCount[side] < MIN_MOVES_FOR_RATING || !listedRatings[side]) continue;
    const label = document.querySelector(`.player.${side} .played-like`);
    const rating = estimateRating(accuracy[side], listedRatings[side], moveCount[side]);
    label.textContent = `played like ${rating}`;
    label.title =
      `Accuracy ${accuracy[side].toFixed(1)}%. ` +
      'The estimate uses this accuracy and the rating of the player.';
  }
}

function renderAnalysis() {
  const node = shownNode();
  const result = node.result;
  const lines = result?.lines ?? [];
  const score = result?.score ?? lines[0];

  renderStatus(result);
  renderEvalBar(score);
  renderVerdict(node);

  if (result?.end) {
    engineLinesEl.replaceChildren(el('li', 'engine-note', result.end));
  } else {
    engineLinesEl.replaceChildren(...lines.map(renderLine));
  }

  renderShapes();
}

// Draws the arrows of the engine moves and the badge of the last move on the board.
function renderShapes() {
  const node = shownNode();
  ground.setAutoShapes([...lineArrows(node.fen, node.result?.lines ?? []), ...gradeBadge(node)]);
}

// The arrows of the engine moves in a position.
function lineArrows(fen, lines) {
  const arrow = (line, brush, lineWidth) => ({
    orig: line.pv[0].slice(0, 2),
    dest: line.pv[0].slice(2, 4),
    brush,
    ...(lineWidth && { modifiers: { lineWidth } }),
  });
  if (!lines.length) return [];
  if (lines[hoveredLine]) return [arrow(lines[hoveredLine], BEST_ARROW)];

  const forWhite = whiteToMove(fen);
  const bestChance = winChance(lines[0], forWhite);
  const others = lines.slice(1).flatMap((line) => {
    const shift = bestChance - winChance(line, forWhite);
    if (shift < 0 || shift >= MAX_ARROW_SHIFT) return [];
    return [arrow(line, OTHER_ARROW, Math.round(OTHER_ARROW_WIDTH - shift * WIDTH_LOSS))];
  });
  // The arrow of the best move is last, so the board draws it on top.
  return [...others, arrow(lines[0], BEST_ARROW)];
}

// The badge of the last move, on the square that the piece moved to.
function gradeBadge(node) {
  if (!node.grade) return [];
  return [{ orig: node.move.to, customSvg: { html: squareBadgeSvg(node.grade) } }];
}

function renderStatus(result) {
  if (!searchers.length) return;
  const depth = result?.depth ? ` · depth ${result.depth}` : '';
  engineNameEl.textContent = `${ENGINE_NAME}${depth}`;

  const done = mainline.filter((node) => node.result?.complete).length;
  engineProgressEl.textContent =
    done < mainline.length ? `Analyzing ${done}/${mainline.length}` : 'Analysis complete';
}

function renderEvalBar(score) {
  evalBarEl.classList.toggle('pending', !score);
  evalBarEl.classList.toggle('flipped', flipped);
  if (!score) {
    evalFillEl.style.height = '50%';
    evalLabelEl.textContent = '';
    return;
  }

  evalFillEl.style.height = `${whiteShare(score)}%`;

  // The number is at the end of the bar of the side that is better.
  const whiteIsBetter = isGoodForWhite(score);
  const whiteAtBottom = !flipped;
  evalLabelEl.textContent = formatScore(score, { digits: 1, sign: false });
  evalLabelEl.className = [
    whiteIsBetter ? 'for-white' : 'for-black',
    whiteIsBetter === whiteAtBottom ? 'at-bottom' : 'at-top',
  ].join(' ');
}

function renderLine(line, index) {
  const item = el('li', `line${index + 1}`);
  const score = el('span', `score ${isGoodForWhite(line) ? 'for-white' : 'for-black'}`);
  score.textContent = formatScore(line, { digits: 2, sign: true });
  item.append(score, renderPv(shownNode().fen, line.pv));
  if (nextNode()?.move.lan === line.pv[0]) item.append(el('span', 'played', 'played'));
  return item;
}

// Shows a list of UCI moves as text, for example "12. Nf3 d5 13. c4".
function renderPv(fen, pv) {
  const container = el('span', 'pv');
  const chess = new Chess(fen);

  pv.slice(0, PV_LENGTH).every((uci, index) => {
    const number = chess.moveNumber();
    const white = chess.turn() === 'w';
    let move;
    try {
      move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      return false;
    }
    if (white) container.append(el('span', 'number', `${number}. `));
    else if (index === 0) container.append(el('span', 'number', `${number}… `));
    container.append(el(index === 0 ? 'b' : 'span', '', `${move.san} `));
    return true;
  });
  return container;
}

// The name of a UCI move in a position, for example "Nf3". Returns null if the move is not legal.
function sanOf(fen, uci) {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return null;
  }
}

// ---------- Scores ----------
// A score is { cp } (centipawns) or { mate } (moves to mate), from White's point of view.

function isGoodForWhite(score) {
  if ('mate' in score) return score.mate > 0 || score.winner === 'white';
  return score.cp >= 0;
}

function formatScore(score, { digits, sign }) {
  const good = isGoodForWhite(score);
  const minus = sign && !good ? '-' : '';
  if ('mate' in score) return score.mate === 0 ? '#' : `${minus}M${Math.abs(score.mate)}`;
  const pawns = (Math.abs(score.cp) / 100).toFixed(digits);
  if (Number(pawns) === 0) return pawns;
  return `${sign && good ? '+' : minus}${pawns}`;
}

// The part of the evaluation bar that is white, in percent.
function whiteShare(score) {
  if ('mate' in score) return isGoodForWhite(score) ? 100 : 0;
  return Math.max(4, Math.min(96, whiteWinPercent(score)));
}

// ---------- Helpers ----------

function whiteToMove(fen) {
  return fen.split(' ')[1] === 'w';
}

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

function el(tag, className = '', text = '') {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}
