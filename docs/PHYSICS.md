# How the riding works

Sidecut runs its own small physics engine for one thing only: a person on a
snowboard. It lives in `src/engine/` and has no dependency on the renderer, so
the tests run it headless in Node. It steps at a fixed 120 Hz no matter the
frame rate, and the renderer interpolates between steps.

Every number in `src/engine/config.js` is marked either **[lit]** (taken from
published measurements) or **[tune]** (chosen for feel, but kept inside the
physically plausible range). This page explains the model and where each part
comes from.

## The rider

The rider is a mass (80 kg, rider plus board) carried on a pair of legs. The
legs are a spring-damper between the board and the centre of mass, tuned to
about 2 Hz, which feels like knees soaking up bumps. Crouching shortens the
spring, the pop extends it, and landings compress it. When the legs run out of
reach the board leaves the snow on its own, which is why you get air off rollers
without pressing anything.

The board is 1.56 m long and doesn't follow single points of the terrain. The
snow plane under it is fitted from the nose, the tail and both edges, so it
bridges small dips like a real board does.

The visible body is posed from the physics state every step (`pose.js`):
fifteen joints solved from where the board is, how far the legs are bent, the
edge angle, the lean, grabs and presses. A crash hands those joints to a Verlet
ragdoll with distance constraints (`ragdoll.js`), the method described in
Jakobsen's *Advanced Character Physics* (GDC 2001), which is cheap and stable
enough to tumble down any slope without exploding.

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

(the same balance equation used for cyclists on a velodrome). The engine takes
the larger of the two radii, geometry or balance, so slow riders can't carve
tight arcs they couldn't stand up in, and fast riders carve exactly the arc the
board draws.

Whether the edge holds depends on how much sideways force the snow can take.
The engine compares the force needed to cancel the board's sideways sliding
against a grip limit. Below the limit you **carve**: no sideways slip, a clean
pencil line in the snow, and no speed lost to scraping. Above it you **skid**:
the edge machines the snow, kinetic resistance drops to roughly half the static
grip, and you lose speed. That difference between a clean carve and a skidded
turn is what real side-slipping studies measure (Tada & Hirano's snow-machining
work; the 2021 side-slipping review in *Frontiers in Mechanical Engineering*).
A flat base grips very little, an engaged edge a lot, and powder sits in
between. Pressing S is a deliberate skid (a speed check), with the board
slashed sideways.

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

**The pop.** Space crouches (loading the leg spring) and releasing it pops. The
impulse ranges from 1.6 to 3.6 m/s depending on how long you held: less than a
standing countermovement jump (about 2.5–3 m/s), because your feet are
strapped to a board.

**Rotation is set at takeoff.** In the air, angular momentum can't change
(there's nothing to push against), so real riders generate almost all of their
spin before they leave the lip. That's what high-speed video of big-air
takeoffs shows (*Applied Sciences*, 2025). Sidecut works the same way. Holding
the arrows while crouched winds up rotation, and you release it with the pop.
In the air, tucking or grabbing changes your moment of inertia, so you spin
faster while keeping the same momentum. Tucking roughly halves the somersault
inertia, which is the twisting-somersault mechanics Yeadon measured in divers
and gymnasts. The inertias are diagonal in the board's frame: spinning around
your long axis is cheap, and flips cost about four times as much.

Pure physics would make spins unchangeable once you leave the snow, which is
accurate but not fun. So there's a small amount of air control on top. The
"feel" setting scales it: **real** keeps it to 30%, **arcade** gives 170%.

**Pitch.** A ramp's curved transition (and the lip, where the snow drops away)
would throw a rider end over end if that rotation carried into the air. Riders
manage their pitch at the lip so the board meets the landing slope. The engine
predicts the ballistic flight to touchdown and sets the pitch rate that lines
the board up with the landing there. Your own flips (W/S) go on top.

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

## Courses

Every course comes from a code like `OWL-482`. The code seeds the generator, so
the same code always gives the same mountain, and friends in a party ride the
same one.

The run is built as a sequence of pitches (cruisers, steeps, a terrain park)
along a winding fall line, with a valley carved around it. The generator
simulates a rider's speed down the whole run with the same friction and drag as
the engine, so it knows how fast you'll arrive at each feature.

Kickers are **tabletops designed for the speeds that can actually arrive**:

- The lip height (1.0–1.7 m) and takeoff angle (13–18°) are picked first, then
  the circular transition is sized to match.
- The landing is shaped with the **constant equivalent fall height** method
  from Petrone et al. (2017). The generator marches down from the knuckle and,
  at each point, picks the slope that gives a rider landing there the same
  0.75 m EFH. Short, medium and long jumpers all get the same soft landing.
- The landing continues until even a full pop at the top approach speed is
  down, then blends into a run-out.

The test suite (`tests/engine.test.js`) checks that the terrain is finite and
continuous on 60 random courses, that every kicker's landing stays soft across
its whole design speed window, that rails and boxes sit just above the snow,
and that an autopilot rider (pressing keys like a player would) gets from the
top to the bottom of 25 random courses with almost no crashes.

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
