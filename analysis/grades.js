// The names, colors, and icons of the move grades. Each icon is a small SVG
// picture in a box of 24 x 24 units, in white on a circle that has the color of the grade.

const line = (d) =>
  `<path d="${d}" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;

const text = (value) =>
  `<text x="12" y="16.7" text-anchor="middle" font-family="system-ui, sans-serif" ` +
  `font-size="${value.length > 1 ? 12.5 : 15}" font-weight="800" fill="#fff">${value}</text>`;

const STAR = `<path d="${starPath(12, 12.4, 7.4, 3.1)}" fill="#fff"/>`;

const THUMB =
  '<g transform="translate(5.3 4.7) scale(0.56)" fill="#fff">' +
  '<path d="M1 10.5h5V22H1z"/>' +
  '<path d="M8 22V10.5L12.6 1c1.7.2 2.9 1.6 2.9 3.3 0 .6-.1 1.1-.3 1.7l-1.1 3h6.2c1.5 0 2.6 1.4 2.3 2.9l-1.7 8c-.3 1.2-1.3 2.1-2.6 2.1z"/>' +
  '</g>';

const CHECK = line('M7 12.6l3.4 3.4L17 8.6');
const CROSS = line('M8 8l8 8M16 8l-8 8');
const ARROW = line('M6.5 12h10.5M13 7.8l4.2 4.2-4.2 4.2');

// label is the name of the grade. text completes the sentence "<move> is ...".
export const GRADES = {
  brilliant: { label: 'Brilliant', text: 'a brilliant move', color: '#1aa79f', icon: text('!!') },
  great: { label: 'Great', text: 'a great move', color: '#4f86b3', icon: text('!') },
  best: { label: 'Best', text: 'the best move', color: '#6fa53a', icon: STAR },
  excellent: { label: 'Excellent', text: 'an excellent move', color: '#6fa53a', icon: THUMB },
  good: { label: 'Good', text: 'a good move', color: '#6d9079', icon: CHECK },
  forced: { label: 'Forced', text: 'the only legal move', color: '#86837f', icon: ARROW },
  inaccuracy: { label: 'Inaccuracy', text: 'an inaccuracy', color: '#e0ae1f', icon: text('?!') },
  mistake: { label: 'Mistake', text: 'a mistake', color: '#e08326', icon: text('?') },
  miss: { label: 'Miss', text: 'a missed chance', color: '#e8644f', icon: CROSS },
  blunder: { label: 'Blunder', text: 'a blunder', color: '#c5302c', icon: text('??') },
};

// The badge of a grade as SVG text, for the move list.
export function badgeSvg(grade) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true">${circle(grade)}</svg>`;
}

// The badge of a grade for a square of the board, at the top right corner. Chessground
// draws this text in a box of 100 x 100 units that is the square.
export function squareBadgeSvg(grade) {
  return `<g transform="translate(62 -4) scale(1.75)">${circle(grade, 'stroke="rgb(0 0 0 / 0.35)" stroke-width="0.8"')}</g>`;
}

function circle(grade, attributes = '') {
  const { color, icon } = GRADES[grade];
  return `<circle cx="12" cy="12" r="12" fill="${color}" ${attributes}/>${icon}`;
}

// The outline of a star with five points.
function starPath(centerX, centerY, outer, inner) {
  const points = [];
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    points.push(
      `${(centerX + radius * Math.cos(angle)).toFixed(2)} ${(centerY + radius * Math.sin(angle)).toFixed(2)}`,
    );
  }
  return `M${points.join('L')}Z`;
}
