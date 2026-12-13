// Runs Stockfish in a Web Worker and talks to it with the UCI protocol.
// One engine uses one CPU core and runs one search at a time.

const ENGINE_URL = new URL('../vendor/stockfish/stockfish-19-lite-single.js', import.meta.url);

export const ENGINE_NAME = 'Stockfish 19 Lite';

const START_TIMEOUT = 10000; // milliseconds

export class Engine {
  #worker = new Worker(ENGINE_URL);
  #waiters = []; // { test, resolve }: resolved by the first output line that matches
  #search = null; // the search that is running

  constructor() {
    this.#worker.addEventListener('message', (event) => this.#onLine(String(event.data)));
  }

  // Rejects if the engine does not start. If Chrome blocks WebAssembly, the
  // worker gives no error, so there is also a time limit.
  async start({ multiPv = 3 } = {}) {
    let timer;
    const failed = new Promise((_, reject) => {
      this.#worker.addEventListener(
        'error',
        (event) => reject(new Error(event.message || 'the worker did not load')),
        { once: true },
      );
      timer = setTimeout(() => reject(new Error('no answer from the engine')), START_TIMEOUT);
    });
    try {
      await Promise.race([this.#handshake(multiPv), failed]);
    } catch (error) {
      this.#worker.terminate();
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  // Searches the position to the given depth.
  // onUpdate gets { depth, lines } each time the engine has better data.
  // Each line is { cp } or { mate }, from White's point of view, and pv: a list of UCI moves.
  // Resolves with { depth, lines, complete }. complete is false if stop() ended the search.
  analyze(fen, depth, onUpdate) {
    if (this.#search) throw new Error('A search is already in progress.');
    const whiteToMove = fen.split(' ')[1] === 'w';

    return new Promise((resolve) => {
      this.#search = { whiteToMove, onUpdate, resolve, lines: [], stopped: false };
      this.#send(`position fen ${fen}`);
      this.#send(`go depth ${depth}`);
    });
  }

  // Ends the search that is running. Its analyze() promise then resolves.
  stop() {
    if (!this.#search || this.#search.stopped) return;
    this.#search.stopped = true;
    this.#send('stop');
  }

  async #handshake(multiPv) {
    this.#send('uci');
    await this.#waitFor((line) => line === 'uciok');
    this.#send('setoption name Hash value 32');
    this.#send(`setoption name MultiPV value ${multiPv}`);
    this.#send('isready');
    await this.#waitFor((line) => line === 'readyok');
  }

  #send(command) {
    this.#worker.postMessage(command);
  }

  #waitFor(test) {
    return new Promise((resolve) => this.#waiters.push({ test, resolve }));
  }

  #onLine(line) {
    const index = this.#waiters.findIndex((waiter) => waiter.test(line));
    if (index !== -1) this.#waiters.splice(index, 1)[0].resolve(line);

    const search = this.#search;
    if (!search) return;

    if (line.startsWith('bestmove')) {
      this.#search = null;
      search.resolve({ ...snapshot(search), complete: !search.stopped });
    } else if (line.startsWith('info') && parseInfo(line, search)) {
      search.onUpdate?.(snapshot(search));
    }
  }
}

const INFO =
  /\bdepth (\d+) .*\bmultipv (\d+) .*\bscore (cp|mate) (-?\d+)( lowerbound| upperbound)? .*\bpv (.+)$/;

// Puts the data of an "info" line into search.lines. Returns false if the line has no usable data.
function parseInfo(line, search) {
  const match = line.match(INFO);
  if (!match || match[5]) return false;
  const [, depth, multiPv, type, value, , pv] = match;
  const score = Number(value) * (search.whiteToMove ? 1 : -1);
  search.lines[Number(multiPv) - 1] = {
    depth: Number(depth),
    [type]: score,
    pv: pv.trim().split(' '),
  };
  return true;
}

function snapshot(search) {
  const lines = search.lines.filter(Boolean);
  return { depth: lines[0]?.depth ?? 0, lines };
}
