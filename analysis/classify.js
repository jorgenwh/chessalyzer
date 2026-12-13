// Gives each move a grade, in a way that is similar to the Game Review of chess.com.
// The base grades use the win chance that a move loses. chess.com calls this
// "expected points" and gives the limits in its help pages. chess.com does not
// say how it finds brilliant, great, and missed moves, so those rules are estimates.

import { Chess } from '../vendor/chess.js';
import { whiteWinPercent } from './rating.js';

// The largest loss of win chance (0 to 1) for each base grade.
const LOSS_LIMITS = [
  ['excellent', 0.02],
  ['good', 0.05],
  ['inaccuracy', 0.1],
  ['mistake', 0.2],
  ['blunder', Infinity],
];

const BAD_MOVE_LOSS = 0.1; // a move with this loss is a mistake or a blunder

// Brilliant: a good sacrifice of a piece.
const SACRIFICE_POINTS = 2; // the least material that counts, for example a rook for a knight
const BRILLIANT_MAX_LOSS = 0.02; // the move is the best move or almost the best move
const BRILLIANT_MIN_CHANCE = 0.45; // the position after the move is not bad
const WON_ANYWAY_CHANCE = 0.9; // with this win chance without the move, the move is not special

// Great: the only good move.
const GREAT_MIN_GAP = 0.15; // how much better the move is than the next best move
const GREAT_MAX_OTHER = 0.7; // the next best move does not also win
const GREAT_MIN_CHANCE = 0.25; // the position after the move is not lost

// Miss: the player does not use a mistake of the opponent, but is not worse than before it.
const MISS_MARGIN = 0.05;

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const CAPTURE_ORDER = 'pnbrqk'; // the piece of least value captures first

// The score of a position from its engine result.
export function scoreOf(result) {
  return result.score ?? result.lines[0];
}

// The win chance (0 to 1) of White or of Black for a score.
export function winChance(score, forWhite) {
  const white = whiteWinPercent(score) / 100;
  return forWhite ? white : 1 - white;
}

// The win chance (0 to 1) that a move lost.
// before and after are the engine results of the positions before and after the move.
export function moveLoss(move, before, after) {
  const best = before.lines[0];
  if (move.lan === best.pv[0]) return 0;
  const white = move.color === 'w';
  return Math.max(0, winChance(best, white) - winChance(scoreOf(after), white));
}

// Returns the grade of a move: 'brilliant', 'great', 'best', 'excellent', 'good',
// 'inaccuracy', 'mistake', 'miss', 'blunder', or 'forced'.
// move is a move object of chess.js. previous is { move, loss } for the move
// before this move, or null.
export function classify({ move, before, after, previous }) {
  if (new Chess(move.before).moves().length === 1) return 'forced';

  const white = move.color === 'w';
  const [first, second] = before.lines;
  const isBest = move.lan === first.pv[0];
  const loss = moveLoss(move, before, after);
  const chanceBest = winChance(first, white);
  const chanceAfter = winChance(scoreOf(after), white);
  // The win chance with the best move that is not this move.
  const other = isBest ? second : first;
  const chanceOther = other ? winChance(other, white) : 0;

  if (
    loss <= BRILLIANT_MAX_LOSS &&
    chanceAfter >= BRILLIANT_MIN_CHANCE &&
    chanceOther < WON_ANYWAY_CHANCE &&
    isSacrifice(move)
  ) {
    return 'brilliant';
  }

  if (isBest) {
    const onlyGoodMove =
      Boolean(second) &&
      chanceBest - chanceOther >= GREAT_MIN_GAP &&
      chanceOther < GREAT_MAX_OTHER &&
      chanceBest >= GREAT_MIN_CHANCE;
    // A capture that wins material immediately is not hard to find.
    const isRecapture = Boolean(move.captured && previous?.move.captured) && previous.move.to === move.to;
    const isEasy = isRecapture || materialBalance(move) >= SACRIFICE_POINTS;
    return onlyGoodMove && !isEasy ? 'great' : 'best';
  }

  if (
    loss >= BAD_MOVE_LOSS &&
    previous?.loss >= BAD_MOVE_LOSS &&
    chanceAfter >= chanceBest - previous.loss - MISS_MARGIN
  ) {
    return 'miss';
  }
  return LOSS_LIMITS.find(([, limit]) => loss <= limit)[0];
}

// True if the move gives up material: the opponent can capture the moved piece and
// win material, and the piece was safe on its old square.
function isSacrifice(move) {
  if (move.piece === 'p' || move.piece === 'k' || move.promotion) return false;
  if (materialBalance(move) > -SACRIFICE_POINTS) return false;
  return captureGain(withOtherSideToMove(move.before), move.from) < SACRIFICE_POINTS;
}

// The material that the move wins (or loses, if negative), in points: the piece that
// it captures, minus the material that the opponent can win on the square of the move.
function materialBalance(move) {
  const taken = move.captured ? PIECE_VALUE[move.captured] : 0;
  return taken - captureGain(new Chess(move.after), move.to);
}

// The material that the side to move can win with captures on the square, in points.
// The two sides capture in turn, each with the piece of least value, and each side
// can stop when the next capture loses material.
function captureGain(chess, square) {
  if (!chess) return 0;
  const captures = chess
    .moves({ verbose: true })
    .filter((move) => move.to === square && move.captured && !move.isEnPassant());
  if (!captures.length) return 0;

  captures.sort((a, b) => CAPTURE_ORDER.indexOf(a.piece) - CAPTURE_ORDER.indexOf(b.piece));
  const capture = captures[0];
  chess.move(capture);
  const gain = PIECE_VALUE[capture.captured] - captureGain(chess, square);
  chess.undo();
  return Math.max(0, gain);
}

// The same position, but the other side moves. Returns null if that position is not possible.
function withOtherSideToMove(fen) {
  const parts = fen.split(' ');
  parts[1] = parts[1] === 'w' ? 'b' : 'w';
  parts[3] = '-';
  try {
    return new Chess(parts.join(' '));
  } catch {
    return null;
  }
}
