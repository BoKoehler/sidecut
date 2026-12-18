# How the riding works

Sidecut runs its own small physics engine for one thing only: a person on a
snowboard. It lives in `src/engine/` and has no dependency on the renderer, so
the tests run it headless in Node. It steps at a fixed 120 Hz no matter the
frame rate, and the renderer interpolates between steps.

Every number in `src/engine/config.js` is marked either **[lit]** (taken from
published measurements) or **[tune]** (chosen for feel, but kept inside the
physically plausible range). This page explains the model and where each part
comes from.

## One engine, all the time

There is no "riding mode", "air mode" or "rail mode" in Sidecut. The rider and
board are one rigid body: a mass, an angular momentum, and an inertia that
changes with your posture. The same integrator runs every step whether you're
carving, flying or grinding. The engine steps at 120 Hz, with four substeps
inside each step (480 Hz). `mode` is only a label for the HUD, sounds and trick
names. Nothing changes how the physics runs when the label flips, so there's no
moment where the game takes over: what you did on the lip is what you fly.

**Contact points.** The body touches the world only through 14 points: five
stations along each edge, plus the upturned nose and tail. A point that dips
into the snow is pushed back out by a compliant contact, firm on groomers and
soft in powder (where a faster board planes higher). Packed snow doesn't spring
back, so a point that's lifting out gets eight times the damping of one going
in. That's why a landing sticks instead of bouncing. The board leaves the snow
only when the snow stops pushing, so you get air off rollers and lips without
pressing anything.

**Legs.** The push from the snow reaches your body through the legs: a ~2 Hz
spring-damper carrying a 6 kg board (boots and bindings included). Crouching
shortens the legs, the pop extends them, and landings compress them. The snow's
damping on the board is integrated implicitly, so a stiff, damped contact on a
light board can't chatter. When a hit drives the knees in, they give rather
than spring you back up, and standing up afterwards eases in.

**Muscles.** Your ankles and knees hold an edge angle and a pitch, and your
hips pivot the board. They're controllers that push against the snow under the
centre of pressure, so their strength scales with how hard the snow (or the
rail) pushes back. In the air there's nothing to push against, so angular
momentum stays fixed: tucking spins you faster, and only a small shape-change
steer is left.

**Balance.** Your body leans along the force the snow pushes back with, so in a
carve you lean into the turn by exactly the right amount. That force can swing
faster than a body can follow: a caught edge, a crooked landing. Then the lean
lags, the push acts off your centre of mass, and you go down.

The visible body is posed from the physics state every step (`pose.js`):
fifteen joints solved from where the board is, how far the legs are bent, the
edge angle, the lean, grabs and presses. A crash hands those joints to a Verlet
ragdoll with distance constraints (`ragdoll.js`), the method described in
Jakobsen's *Advanced Character Physics* (GDC 2001), which is cheap and stable
enough to tumble down any slope. Its start is lifted out of the snow in one
piece and its joints are speed-limited, so a head-first slam can't fling it.

## Turning: carving and skidding

A snowboard turns because its edges are curved. Tilt the board on edge, press
it into the snow, and it bends into an arc. The radius of that arc follows from
the sidecut radius and the edge angle:

    R_carve = R_sidecut × cos(edge angle)

This is the classic result for skis and boards (Howe, summarised in the
*Physics of Skiing* notes, and in *Modelling of carving turns in alpine
skiing*). Sidecut radii for 150–160 cm boards sit around 6–8 m, so Sidecut
uses 7.6 m.

A rider can only hold an edge angle they can balance. Leaning into a turn at
speed v on radius R needs

    tan(lean) = v² / (g R)

(the same balance equation used for cyclists on a velodrome). The arc is never
tighter than balance allows, so slow riders can't carve tight arcs they
couldn't stand up in, and fast riders carve exactly the arc the board draws.

Grip is friction at every contact point. Each point resists sliding across its
own edge, along the tangent of that arc, up to μ(edge) × the load on that
point. The friction is solved as impulses, point by point, the way
rigid-body engines solve contacts. A gripping edge therefore carves on its own:
no sideways slip, a clean pencil line in the snow, and no speed lost to
scraping. Ask more of it than the snow can hold and the nose or the tail lets
go first and skids. A skidding edge machines the snow, its resistance drops to
about half the static grip, and you lose speed. That difference between a clean
carve and a skidded turn is what real side-slipping studies measure (Tada &
Hirano's snow-machining work; the 2021 side-slipping review in *Frontiers in
Mechanical Engineering*). A flat base grips very little, an engaged edge a lot,
and powder sits in between.

**Speed checks.** S is a deliberate skid. It sets a skid angle, up to 84° across
your direction of travel for a full speed check. Your hips swing the board round
to it, and the edge digs in once you're there. A full speed check takes you from
about 43 km/h to a near stop in under two seconds (about 0.6 g). A light touch
gives a controlled drift that scrubs a little speed without stopping you.

## Steering with a keyboard

A key is either down or up, but a rider's weight isn't. Rolling from a flat
board onto an edge is a whole-body movement: knees, hips and shoulders, and it
takes a moment. So A and D don't set the edge angle directly. They set where
your weight *wants* to be, and a critically damped spring moves it there (no
overshoot, no wobble). At speed it takes about 0.6 s to roll fully onto an
edge, a bit quicker when you're nearly stopped. A held key carves a deep turn,
a tap gives a small lean for a gentle line change, and letting go settles you
back flat. The numbers are in `FEEL` in `config.js` **[tune]**.

The rider's direction comes from the edge and the board's arc, never straight
from the key. That's what removes the twitchy, "on rails" feel.

## Going fast

- **Snow friction.** A waxed base on snow has a kinetic friction coefficient of
  about 0.02–0.1 depending on temperature, snow type and speed (Colbeck's
  review for the US Army Cold Regions lab). Groomed runs use 0.045 and powder
  0.075, plus a little extra drag for sinking in.
- **Air drag.** Drag is ½ρ·CdA·v². Air density is 0.96 kg/m³, the standard
  atmosphere at about 2500 m. Upright riding uses CdA 0.52 m² and a tuck
  0.30 m², in the range wind-tunnel studies of alpine skiers report. A low,
  compact tuck cuts drag about 23% against a high one (*Sports Engineering*,
  2022). Holding Shift is worth a lot on long straights.

With those two forces you get a terminal speed on each pitch of the course.
The course generator uses the same model to predict how fast you'll arrive at
each jump.

## Jumps

**The pop.** Space crouches and loads the legs, and releasing it pops. The pop
is a push: your legs drive the board into the snow for 0.08 s, with an
impulse from 1.6 to 3.6 m/s depending on how long you held. That's less than a
standing countermovement jump (about 2.5–3 m/s), because your feet are strapped
to a board. The push stops the moment the board leaves the snow. Popping a hair
late, just after the lip, still works, but only a part of it carries ("feel"
setting: **real** 40%, **arcade** 95%), spread over the same push time so
there's no jolt. Straight after the pop your knees pull the board up toward
you, which is what makes an ollie clear the snow.

**Rotation is set at takeoff.** In the air, angular momentum can't change
(there's nothing to push against), so real riders generate almost all of their
spin before they leave the lip. That's what high-speed video of big-air
takeoffs shows (*Applied Sciences*, 2025). Sidecut works the same way. Holding
the arrows while crouched winds your upper body up against the grip of the edge,
and that stored rotation reaches the board over the 0.07 s after it leaves the
snow. A small dead zone means lining up with A/D while crouched doesn't wind
you up by accident. In the air, tucking or grabbing changes your moment of
inertia, so you spin faster while keeping the same momentum. Tucking roughly
halves the somersault inertia, which is the twisting-somersault mechanics
Yeadon measured in divers and gymnasts. The inertias are diagonal in the
board's frame: spinning around your long axis is cheap, and flips cost about
four times as much.

Pure physics would make spins unchangeable once you leave the snow, which is
accurate but not fun. So there's a small amount of air control on top. The
"feel" setting scales it: **real** keeps it to 30%, **arcade** gives 170%.

**Pitch.** A ramp's curved transition (and the lip, where the snow drops away)
would throw a rider end over end if that rotation carried into the air. Riders
manage their pitch at the lip so the board meets the landing slope. The engine
predicts the ballistic flight to touchdown and sets the pitch rate that lines
the board up with the landing there. Your own flips (W/S) go on top.

## Rails and boxes

A rail or box is contact geometry, like the snow. Each one is a polyline of
straight pieces. Where a piece passes under the board's base, inside its
footprint, the base rests on the bar's top line, with contact points where the
bar enters and leaves the footprint. Boxes are wide, so they are three parallel
lines. The same contacts, legs, muscles and balance run on the bar as on snow.
Friction is low in every direction (μ 0.09), so you have to arrive lined up
and balanced: come in crooked or lean off the bar and you slide off it.

A kinked or down-flat-down rail changes angle under you. At a kink the feet
reach for the next piece while the board is still over the bar, and the nose
tips to follow its pitch. The grind carries through the bend instead of ending
there.

## Landings

How hard a landing is depends on the velocity *perpendicular* to the snow you
land on, not your total speed. Terrain-park research expresses it as an
**equivalent fall height**:

    EFH = v_perp² / (2g)

Landing at 1.5 m EFH or less is treated as absorbable (Petrone, Cognolato,
McNeil & Hubbard, 2017). Sidecut grades each landing on EFH, on how far the
board is tilted from the snow, and on how far it's yawed from your direction of
travel:

| grade    | EFH       | tilt     | yaw     |
|----------|-----------|----------|---------|
| stomped  | < 1.5 m   | < 14°    | < 11°   |
| clean    | < 3.2 m   | < 28°    | < 22°   |
| sketchy  | < 5 m     | < 55°    | < 50°   |
| crash    | beyond    | beyond   | beyond  |

Landing while still holding a grab is always sketchy. The "feel" setting scales
these limits a little.

The legs take the hit (they give rather than spring back), and the snow's
one-way damping holds the board down. Whether you ride away depends on the
same balance as everywhere else: land crooked and the push from the snow
swings away from your lean faster than you can follow.

Riders spot their landing and make small corrections on the way down. Sidecut
copies that: on the way down, when you're nearly lined up with the snow and not
pressing a rotation key, the board eases into line with it, even mid-spin. The
"feel" setting decides how strong that is, and **real** keeps it small.

## Courses

Every course comes from a code like `OWL-482`. The code seeds the generator, so
the same code always gives the same mountain, and friends in a party ride the
same one.

The run is built as a sequence of pitches (cruisers, steeps, a terrain park)
along a winding fall line, with a valley carved around it. The generator
simulates a rider's speed down the whole run with the same friction and drag as
the engine, so it knows how fast you'll arrive at each feature.

### Jump lines

A park is a jump line, a rail and box garden, or both. Jump lines are built the
way real parks build them:

- **Small, medium and large tables side by side**, row after row, so you can
  pick your size and stay in your lane.

  | size | lip | takeoff | clears the table from | fastest takeoff (at most) |
  |------|-----|---------|-----------------------|----------------------|
  | S    | 0.75–0.95 m | 14–17° | ~25 km/h | ~43 km/h |
  | M    | 1.3–1.6 m   | 19–23° | ~35 km/h | ~49 km/h |
  | L    | 1.9–2.35 m  | 24–27.5° | ~43 km/h | ~53 km/h |

- **One landing hill shared by all three lanes.** The hill is shaped for the
  biggest jump with the **constant equivalent fall height** method from
  Petrone, Cognolato, McNeil & Hubbard (2017). The generator marches down from
  the knuckle and, at each point, picks the slope that gives a rider landing
  there the same soft impact (about 1 m EFH, under the 1.5 m limit). Short,
  medium and long jumpers all land equally softly.
- **Smaller tables sit further down the hill**, each with its knuckle where the
  hill has dropped to that table's deck height. That keeps the three decks level
  with each other and the landings shared.
- **The ramp costs speed, and the generator knows how much.** Riding up a
  kicker's curved transition, friction rises with the extra load
  (μ·v²/R on top of μ·g) and drag keeps acting. The generator works out the
  speed you'll have at the lip from the speed at its foot with that model, and
  a test checks it against the engine to within 1 m/s.
- **Speed windows are checked by simulation.** The generator flies riders off
  every lip across its speed window, with and without a pop, and narrows the
  window until no speed in it lands hard. The run above a line is pitched so the big lane
  gets its speed straight-lining. The smaller lanes need a speed check, like a
  real park. A speed gauge on the HUD shows whether you're too slow, in the
  window, or too fast for the lane you're lined up on.

### Rail and box garden

Three lanes of jibs on a steady, mellow pitch: boxes, wide and long boxes,
round rails, fat tubes, flat-downs, down-flat-downs and kinks. Each is a
polyline of segments, so you grind a kinked rail through its bends. Entry ramps
are real snow you ride up.

### Natural terrain

Outside the park, the mountain has its own features:

- **Cat-track drops.** A near-flat bench crosses the run, then the snow rolls
  over a rounded edge onto a steep straight landing. Slow riders roll over it;
  fast riders fly it. The bench length and pitch are chosen so that the speed
  arriving at the lip falls in a known window, even for a rider who tucked all
  the way in. The rollover radius and landing pitch are then picked by a grid
  search: a rider rolling off without popping, one popping normally, and one
  popping as hard as possible from just before the lip must all land under the
  safe impact limits. Drops get a DROP sign, flags at the lip and an orange dye
  line across it, because a blind rollover hides what's below.
- **Rollers and side hits you can pump.** A rider leaves the snow on a crest
  when v²·κ (speed squared times the curvature) exceeds g·cos(slope). Each
  roller's height is sized from its length and the speed through it so that
  v²·κ stays under 0.8 g: you feel light and can pump it, but you only leave the
  ground if you pop. Side hits on the run edges are sized the same way.
- **Glades.** On some cruising pitches, islands of trees reach into the edges of
  the run. The snow there is ungroomed powder: slower and softer. The middle of the run always stays open.

### Tests

The test suite (`tests/engine.test.js`) checks that:

- the terrain is finite and continuous on 60 random courses, and never pitches
  flat or uphill;
- trees stay off the run (only glades reach in, and never into the middle);
- rails and boxes sit just above the snow;
- every kicker's landing stays soft across its whole design speed window;
- a full simulated rider (upright, tucked, and tucked with a pop) lands every
  natural drop on 20 courses without crashing;
- an autopilot rider, pressing keys like a player would, gets from the top to
  the bottom of 25 random courses;
- the engine never jumps: through a full run, mode changes included, speed
  changes by less than 1.5 m/s and position by less than one step's travel
  between steps, and the board never turns faster than 25 rad/s;
- a rider lined up on a rail or box grinds it nearly end to end, on every jib
  of several courses;
- a speed check scrubs speed without falling, and a light one only drifts;
- the speed the course predicts at each kicker's lip matches the engine.

## The body, the clothes and the camera

The rider's clothes are cut like baggy park outerwear: pants, sleeves and
jacket are tubes rebuilt every frame along the skeleton, so knees and elbows
bend through the fabric, and fixed fold noise gives creases. The jacket twists
between the hip line and the shoulder line as the upper body counter-rotates,
the way riders wind up before a spin. When you crouch, the jacket drapes over
your legs. Each ring of the hem reaches out over the slice of thigh, shin or
waistband that runs through it, on that side only, so knees don't poke through
and the back of the jacket doesn't balloon. The head turns toward where you're
travelling, within the range a neck can turn.

The cloth moves on its own (`riderModel.js`):

- **Springs.** The jacket hem, each pant leg, each sleeve and a dropped hood
  sit on a damped spring (2–3.6 Hz). The body's rest shape already hangs the
  cloth at one g, so the springs are driven by the rest of the gravity you
  feel, which is gravity minus the body's acceleration. So the hem lags a
  jerk, sags into a landing and bounces back, and floats up in the air. In a
  carve you lean so that the felt gravity runs down your body, so the cloth
  stays put instead of flying sideways.
- **Air.** The air streaming past presses the windward side of the pants,
  sleeves and jacket flat against you. The lee side billows and ripples, with
  waves running back along the fabric, and it all grows with speed. A fast
  spin flares the jacket hem out like a skirt.
- **Cords.** Hood strings, drawcord toggles at the hem and ponytails are short
  Verlet chains with gravity and air drag, kept out of the head and torso.
  They hang when you stop, stream back at speed and float in the air.
- **Details.** A zip placket and pull, a hand-drawn badge on the chest, thigh
  cargo pockets, reinforced knees, cuffs on the mitts. Every outfit comes from
  a seed, so the same rider always dresses the same way and friends see your
  outfit.

The chase camera follows on springs set relative to the rider, not to a point
in the world. A world-space spring falls behind by about 2v/ω, roughly 7 m at
80 km/h, which makes a fast rider tiny on screen. A relative spring holds the
same framing at any speed.

## Sources

- Howe / *Physics of Skiing* notes: https://arxiv.org/abs/physics/0310086
- *Modelling of carving turns in alpine skiing*: https://arxiv.org/abs/1812.02539
- Carved turn (overview): https://en.wikipedia.org/wiki/Carved_turn
- Snowboard sidecut and carve radius calculator: https://natewaddoups.github.io/SidecutCalculator.html
- Balance (lean) equation, velodrome cycling: https://arxiv.org/abs/2201.06788
- Colbeck, *A Review of the Processes that Control Snow Friction* (CRREL, 1992): https://apps.dtic.mil/sti/pdfs/ADA252362.pdf
- Snow and ski friction review, *Frontiers in Mechanical Engineering* (2021): https://www.frontiersin.org/articles/10.3389/fmech.2021.690425/full
- Side-slipping and edge mechanics, *Sports Engineering* (2021): https://link.springer.com/article/10.1007/s12283-021-00340-7
- Tuck aerodynamics, *Sports Engineering* (2022): https://link.springer.com/article/10.1007/s12283-022-00385-2
- Petrone, Cognolato, McNeil & Hubbard, terrain-park jump landings and equivalent fall height (2017): https://arxiv.org/abs/1611.04448
- Yeadon, twisting somersaults: https://www.lboro.ac.uk/microsites/ssehs/biomechanics/papers/twistphysics00.pdf and https://www.lboro.ac.uk/microsites/ssehs/biomechanics/papers/aerial00.pdf
- Big-air takeoff mechanics, *Applied Sciences* (2025): https://www.mdpi.com/2076-3417/15/12/6618
- *Olympic Big Air Snowboarders Use Physics to Their Advantage*, Scientific American: https://www.scientificamerican.com/article/olympic-big-air-snowboarders-use-physics-to-their-advantage/
- Jakobsen, *Advanced Character Physics* (GDC 2001): https://www.gamedeveloper.com/programming/advanced-character-physics
