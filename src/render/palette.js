// The whole game is drawn with a small set of inks on warm paper.
export const INK = {
  paper: [0.957, 0.933, 0.878],      // warm cream
  paperShade: [0.90, 0.875, 0.81],
  ink: [0.122, 0.141, 0.204],        // blue-black ballpoint
  snowLit: [0.965, 0.95, 0.905],
  snowMid: [0.80, 0.85, 0.89],
  snowShadow: [0.58, 0.67, 0.79],
  snowDeep: [0.42, 0.51, 0.66],
  sky: [0.80, 0.87, 0.91],
  skyHigh: [0.62, 0.75, 0.86],
  haze: [0.86, 0.89, 0.90],
  sun: [0.93, 0.36, 0.22],           // riso vermilion
  pine: [0.20, 0.33, 0.32],
  pineShadow: [0.10, 0.17, 0.21],
  bark: [0.36, 0.25, 0.20],
  rock: [0.55, 0.53, 0.52],
  rockShadow: [0.30, 0.31, 0.36],
  dye: [0.18, 0.42, 0.78],           // kicker lip dye line
  flag: [0.88, 0.33, 0.18],
  wood: [0.66, 0.46, 0.30],
};

// Jacket colours, one per rider in a party.
export const JACKETS = [
  { name: 'vermilion', jacket: '#d9472b', pants: '#2b2f45', hat: '#e9b53f', board: '#2f53a0' },
  { name: 'mustard', jacket: '#e2a73b', pants: '#3a2f45', hat: '#d9472b', board: '#2c8a84' },
  { name: 'teal', jacket: '#2c8a84', pants: '#24283a', hat: '#e8772e', board: '#d9718f' },
  { name: 'plum', jacket: '#7d4a78', pants: '#2b3245', hat: '#e2a73b', board: '#e8772e' },
  { name: 'cobalt', jacket: '#2f53a0', pants: '#3b3428', hat: '#d9718f', board: '#e2a73b' },
  { name: 'moss', jacket: '#6b8b3a', pants: '#2b2f45', hat: '#d9472b', board: '#7d4a78' },
  { name: 'rose', jacket: '#d9718f', pants: '#2c3040', hat: '#2c8a84', board: '#d9472b' },
  { name: 'tangerine', jacket: '#e8772e', pants: '#26304a', hat: '#2f53a0', board: '#6b8b3a' },
];

export const hexToRgb = (hex) => {
  const v = parseInt(hex.replace('#', ''), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
};
