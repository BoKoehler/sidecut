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
  bendRate: 1.3,            // m/s: how fast the rider crouches or stands up
  ease: 3.2,                // 1/s: ...slowing as the legs get there
  yieldGap: 0.05,           // m: knees give under a hit, down to this far from the actual leg
  yieldRate: 3.0,           // m/s
};

export const POP = {
  // Countermovement jumps reach ~2.5-3 m/s takeoff velocity; strapped to a
  // board, an ollie is less. [lit-range, tune]
  minImpulse: 1.6,
  maxImpulse: 3.6,
  chargeTime: 0.38,
  pushTime: 0.08,           // the legs drive the pop into the snow over this long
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

// The board touches the world only through points along its two edges (plus
// the upturned tips). Snow is a compliant contact: groomed snow compresses a
// centimetre or so under a rider, powder much more, and a planing board rides
// higher the faster it goes. [lit-range, tune]
export const CONTACT = {
  stations: [-0.62, -0.31, 0, 0.31, 0.62],  // contact points along each edge (m from the waist)
  tipZ: 0.76, tipLift: 0.035,                // upturned nose and tail
  halfWaist: 0.125,                          // half the waist width; the sidecut widens it toward the tips
  boardMass: 6,                              // board + boots + bindings, carried on the legs (kg)
  substeps: 4,                               // 480 Hz inside each 120 Hz step
  kGroomed: 9000, cGroomed: 100,             // per point (N/m, N s/m)
  unload: 8,                                 // packed snow doesn't spring back: damping x this while lifting
  kPowder: 1400, cPowder: 60, powderPlaneV: 9,
  kRail: 30000, cRail: 350,
  maxPoint: 12000,
};

export const GRIND = {
  // Waxed base on a steel rail or plastic box top: low friction in every
  // direction, so a crooked arrival or a lean slides you off. [tune]
  friction: 0.09,
  footX: 0.14, footZ: 0.74,                  // the base's footprint a bar can rest under
};

// The rider's muscles: torques the body can put through the board, but only
// while something pushes back. Ankles and knees hold an edge angle and a
// pitch; hips pivot the board. Limits are what a person can produce. [tune]
export const CONTROL = {
  edgeK: 1400, edgeD: 210, edgeMax: 900,     // N m / rad, N m s / rad, N m
  pitchK: 2200, pitchD: 280, pitchMax: 1100,
  yawD: 18, yawMax: 160,
  railYawK: 160,
  balanceRate: 10,                           // 1/s: how quickly the body leans into the snow's push
  balanceMaxRate: 4.5,                       // rad/s: fastest the body can re-lean
  balanceLoss: 50 * Math.PI / 180,           // lean this far off the push and you go down
  storeTime: 0.07,                           // s: wound-up rotation reaching the board after takeoff
};

// Realism presets scale the forgiving bits. 0 = sim, 1 = default, 2 = arcade.
export const REALISM = [
  // pitchMatch: how well the rider sets takeoff pitch to meet the landing (1 = perfectly)
  // railAssist: how much the rider's feet keep the board centred and lined up on a bar
  // latePop: seconds after leaving the snow a pop still counts
  // popCarry: share of a pop's push still owed when the board leaves the snow that you keep
  { name: 'real', airControl: 0.3, landingForgive: 0.85, edgeCatch: 1.0, autoLevel: 0.0, pitchMatch: 0.85, railAssist: 0.2, railNoise: 1.0, latePop: 0.04, popCarry: 0.4 },
  { name: 'balanced', airControl: 1.0, landingForgive: 1.0, edgeCatch: 0.35, autoLevel: 0.6, pitchMatch: 0.95, railAssist: 0.65, railNoise: 0.45, latePop: 0.11, popCarry: 0.8 },
  { name: 'arcade', airControl: 1.7, landingForgive: 1.35, edgeCatch: 0.0, autoLevel: 1.4, pitchMatch: 1.0, railAssist: 1.0, railNoise: 0.0, latePop: 0.13, popCarry: 0.95 },
];

export const PHYS_HZ = 120;
export const PHYS_DT = 1 / PHYS_HZ;
