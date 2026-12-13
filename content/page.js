// Runs in the page's own JS world, because only that world can read the
// game object that chess.com attaches to its <wc-chess-board> element.
// It tells overlay.js when a game ends, and gives it the PGN on request.
(() => {
  const TAG = 'chessalyzer';
  const POLL_MS = 500;

  let liveMoves = null; // moves of the game last seen in progress
  let shownMoves = null; // moves of the finished game the overlay is shown for

  const post = (type, data = {}) =>
    window.postMessage({ source: TAG, type, ...data }, location.origin);

  const getGame = () => document.querySelector('wc-chess-board')?.game ?? null;

  function readState() {
    const game = getGame();
    if (!game) return null;
    try {
      // getTCN() is chess.com's compact move list: 2 characters for each move.
      return { over: game.isGameOver(), moves: String(game.getTCN()) };
    } catch {
      return null;
    }
  }

  function tick() {
    const state = readState();

    if (shownMoves !== null) {
      // The overlay goes away when the finished game is no longer on the board.
      if (!state || !state.over || state.moves !== shownMoves) {
        shownMoves = null;
        post('hide');
      }
    } else if (state?.over && liveMoves && state.moves.startsWith(liveMoves)) {
      // A game that we saw in progress is now over.
      shownMoves = state.moves;
      liveMoves = null;
      post('show');
    }

    if (state && !state.over && state.moves) liveMoves = state.moves;
  }

  setInterval(tick, POLL_MS);

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.source !== TAG) return;
    if (event.data.type !== 'request-game') return;
    const game = getGame();
    if (!game) return;
    post('game', {
      pgn: game.getPGN(),
      flipped: Boolean(game.getOptions().flipped),
    });
  });
})();
