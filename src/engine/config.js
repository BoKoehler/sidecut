// Physical constants and tuning for the Sidecut riding engine.
// Values marked [lit] come from published research; [tune] are game-feel choices
// made inside the physically plausible range. See docs/PHYSICS.md for sources.

export const G = 9.81;

export const RIDER = {
  mass: 80,                 // rider + board, kg
  // Air density at ~2500 m altitude (standard atmosphere) [lit]
  airDensity: 0.96,
  // Drag area Cd*A in m^2. Alpine-skier wind-tunnel work puts upright riding
  // around 0.5-0.6 and a compact tuck much lower; a low tuck cuts drag ~23% vs
  // a high tuck (Sports Engineering 2022). [lit-range, tune]
  cdaUpright: 0.52,
  cdaTuck: 0.30,
  cdaAir: 0.48,
};

export const SNOW = {
  // Kinetic friction of a waxed base on snow is ~0.02-0.1 (Colbeck 1992). [lit]
  muGroomed: 0.045,
  muPowder: 0.075,
  powderSinkDrag: 0.012,    // extra speed-squared drag off-piste [tune]
  // Lateral grip capacity as a multiple of normal load. A flat base side-slips
  // easily; an engaged edge machines a groove and can hold far more (Tada &
  // Hirano's snow-machining work; carving limited by snow shear strength). [tune]
  gripFlat: 0.28,
  gripCarve: 1.55,
  gripPowder: 0.9,
};

export const BOARD = {
  // Snowboard sidecut radius: typically 6-8 m+ at 150-160 cm (Waddoups). [lit]
  sidecutRadius: 7.6,
  length: 1.56,
  width: 0.26,
  // Board must be tilted this far before the sidecut bends into an arc. [tune]
  engageEdge: 3 * Math.PI / 180,
  fullEngageEdge: 14 * Math.PI / 180,
  maxEdge: 62 * Math.PI / 180,
  edgeRate: 4.2,            // rad/s edge-to-edge roll speed [tune]
  pivotRate: 2.4,           // rad/s max rider-driven skid pivot [tune]
};

// How the rider's body answers the keys. Keyboard keys are on/off; people are
// not. These turn a key press into a weight shift with mass behind it. [tune]
export const FEEL = {
  leanOmegaSlow: 11,        // rad/s: weight-shift spring when nearly stopped (~0.35 s)
  leanOmegaFast: 6.2,       // rad/s: at speed (~0.6 s to roll fully onto an edge)
  yawResponse: 5.5,         // 1/s: how quickly rider-driven rotation builds/fades
  slashRate: 3.0,           // rad/s: fastest the board swings round in a speed check
};

export const LEGS = {
  // Leg "suspension": the rider's legs are a spring-damper between the COM and
  // the board. ~2 Hz natural frequency feels like real knee absorption. [tune]
  stiffness: 13000,
  damping: 1250,
  restRide: 0.86,           // board->COM distance riding (m)
  restCrouch: 0.58,
  restTuck: 0.66,
  min: 0.42,                // bottomed out
  max: 1.02,                // fully extended: board leaves snow beyond this
};

export const POP = {
  // Countermovement jumps reach ~2.5-3 m/s takeoff velocity; strapped to a
  // board, an ollie is less. [lit-range, tune]
  minImpulse: 1.6,
  maxImpulse: 3.6,
  chargeTime: 0.38,
};

export const AIR = {
  // Moments of inertia (kg m^2) in the board frame. Spinning about the body's
  // long axis is cheap; flips are expensive; tucking/grabbing roughly halves
  // the somersault inertia (Yeadon 1993 twisting-somersault series). [lit-range]
  inertiaOpen: { spin: 2.7, flip: 11.5, roll: 10.0 },
  inertiaTuck: { spin: 1.7, flip: 5.2, roll: 4.6 },
  // Most rotation is generated before takeoff (2025 big-air takeoff study).
  // Max preloaded spin rate at full wind-up, rad/s. [tune]
  windupSpinRate: 7.8,
  windupFlipRate: 5.0,
  windupTime: 0.45,
  // Game assist: in-air steering torque (as angular accel at open inertia).
  // Real riders can only redistribute momentum, so 'realistic' mode keeps
  // this small. [tune]
  airControl: { spin: 9.0, flip: 7.0, roll: 7.0 },
  // fraction of the board's spin/roll rate on the snow carried into the air [tune]
  lipPitchCarry: 0.35,
};

export const LANDING = {
  // Equivalent fall height h = v_n^2 / 2g. Terrain-park research treats
  // EFH < 1.5 m as absorbable (Petrone, McNeil, Hubbard et al. 2017). [lit]
  cleanEFH: 1.5,
  hardEFH: 3.2,
  crashEFH: 5.0,
  cleanYaw: 22 * Math.PI / 180,     // board vs travel direction
  sketchyYaw: 50 * Math.PI / 180,
  cleanTilt: 28 * Math.PI / 180,    // board up vs snow normal
  sketchyTilt: 55 * Math.PI / 180,
};

export const GRIND = {
  friction: 0.09,
  snapBox: 0.42,       // lateral tolerance (m) to catch a box
  snapRail: 0.26,
  heightTol: 0.38,
};

// Realism presets scale the forgiving bits. 0 = sim, 1 = default, 2 = arcade.
export const REALISM = [
  // pitchMatch: how well the rider sets takeoff pitch to meet the landing (1 = perfectly)
  { name: 'real', airControl: 0.3, landingForgive: 0.85, edgeCatch: 1.0, autoLevel: 0.0, pitchMatch: 0.85 },
  { name: 'balanced', airControl: 1.0, landingForgive: 1.0, edgeCatch: 0.35, autoLevel: 0.6, pitchMatch: 0.95 },
  { name: 'arcade', airControl: 1.7, landingForgive: 1.35, edgeCatch: 0.0, autoLevel: 1.4, pitchMatch: 1.0 },
];

export const PHYS_HZ = 120;
export const PHYS_DT = 1 / PHYS_HZ;
