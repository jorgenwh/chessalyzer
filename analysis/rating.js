// Estimates how well each player played, from the engine scores of all positions.
// A score is { cp } (centipawns) or { mate } (moves to mate), from White's point of view.

// The win chance of White in percent.
export function whiteWinPercent(score) {
  if ('mate' in score) return score.mate > 0 || score.winner === 'white' ? 100 : 0;
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * score.cp)) - 1);
}

// The accuracy of each player in percent, calculated as on lichess
// (https://lichess.org/page/accuracy). scores[n] is the score after n plies.
// Returns { white, black }. A value is null if the player made no moves.
export function gameAccuracy(scores, whiteMovesFirst = true) {
  // As on lichess: a score of more than 10 pawns, or a mate, counts as 10 pawns.
  const win = scores.map((score) => {
    if ('mate' in score) return whiteWinPercent({ cp: whiteWinPercent(score) > 50 ? 1000 : -1000 });
    return whiteWinPercent({ cp: clamp(score.cp, -1000, 1000) });
  });
  const moveCount = win.length - 1;

  // A move has more weight if the win chance changes much in the positions near it.
  const size = clamp(Math.floor(moveCount / 10), 2, 8);
  const windowFor = (move) => {
    const start = clamp(move + 2 - size, 0, Math.max(0, win.length - size));
    return win.slice(start, start + size);
  };

  const sides = { white: [], black: [] };
  for (let move = 0; move < moveCount; move++) {
    const whiteMoved = (move % 2 === 0) === whiteMovesFirst;
    const loss = whiteMoved ? win[move] - win[move + 1] : win[move + 1] - win[move];
    sides[whiteMoved ? 'white' : 'black'].push({
      accuracy: moveAccuracy(loss),
      weight: clamp(standardDeviation(windowFor(move)), 0.5, 12),
    });
  }

  const accuracyOf = (items) => {
    if (!items.length) return null;
    const totalWeight = sum(items.map((item) => item.weight));
    const weighted = sum(items.map((item) => item.accuracy * item.weight)) / totalWeight;
    const harmonic = items.length / sum(items.map((item) => 1 / Math.max(item.accuracy, 0.01)));
    return (weighted + harmonic) / 2;
  };
  return { white: accuracyOf(sides.white), black: accuracyOf(sides.black) };
}

// The mean accuracy of chess.com players in relation to their rating:
// accuracy = BASE_ACCURACY + ACCURACY_PER_100 * rating / 100.
// The values are from 236 rated chess.com games (ratings 200 to 3400) that were
// analyzed with the engine settings of this extension.
const BASE_ACCURACY = 64;
const ACCURACY_PER_100 = 0.78;

// One game tells little about a player. Thus the estimate starts at the rating of
// the player and moves only part of the distance to the rating that fits the accuracy.
const GAME_WEIGHT = 0.4;
const FULL_WEIGHT_MOVES = 20; // a game with fewer moves of the player counts less

// Estimates the rating that a player played like in one game.
// listedRating is the rating of the player. moveCount is the number of moves of the player.
export function estimateRating(accuracy, listedRating, moveCount) {
  // The rating of players who have this accuracy on average.
  const performance = clamp(((accuracy - BASE_ACCURACY) / ACCURACY_PER_100) * 100, 100, 3500);
  const weight = GAME_WEIGHT * Math.min(1, moveCount / FULL_WEIGHT_MOVES);
  const estimate = listedRating + weight * (performance - listedRating);
  return Math.max(100, Math.round(estimate / 50) * 50);
}

// The accuracy of one move in percent. loss is the win chance that the move lost.
function moveAccuracy(loss) {
  if (loss <= 0) return 100;
  return clamp(103.1668 * Math.exp(-0.04354 * loss) - 3.1669 + 1, 0, 100);
}

function standardDeviation(values) {
  const mean = sum(values) / values.length;
  return Math.sqrt(sum(values.map((value) => (value - mean) ** 2)) / values.length);
}

function sum(values) {
  return values.reduce((total, value) => total + value, 0);
}

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}
