# Sidecut

A snowboarding game for you and your friends, drawn in ink on paper.

Every mountain is generated from a short code like `OWL-482`. Share a party
code, everyone drops in on the same mountain, and you race to the bottom
while scoring tricks off small, medium and large jump lines, a rail and box
garden, and natural drops and rollers. It runs in the browser with
nothing to install and no server to pay for.

The riding runs on its own physics engine, and the same simulation runs the
whole time, on snow, in the air and on rails. The board touches the world
through contact points along its edges, your legs soak up the hits, and your
body balances over the push from the snow. It gives you real sidecut carving,
skids that scrub speed, a crouch-and-pop ollie, spins wound up before takeoff,
grinds that carry through kinks, landings graded by how hard you hit, and a
ragdoll when you don't make it. Riders wear baggy outfits that move: hems
swing, pants flap in the wind, and hood strings and ponytails stream behind
you. How it works, and the research behind each choice, is in
[docs/PHYSICS.md](docs/PHYSICS.md).

## Controls (keyboard)

| on the snow | |
|---|---|
| A / D | turn (tip the board on edge) |
| W | lean forward, skate when slow |
| S | speed check: slash sideways |
| Shift | tuck for speed |
| Space | hold to crouch, let go to pop |

| in the air | |
|---|---|
| A / D | spin (hold them while crouched before the lip to wind up) |
| W / S | flip forward / back |
| Q / E | roll: corks and rodeos |
| J / L | indy / melon grab |
| I / K | nose / tail grab |

| on a rail or box | |
|---|---|
| A / D | balance: push against the needle |
| W / S | nose / tail press |
| Space | pop off |

R puts you back at the last safe spot, and Esc pauses. Arrow keys work in
place of WASD.

Steering leans your weight in rather than snapping: hold A or D to roll
onto an edge and carve, tap for a small line change.

When you line up on a jump, a speed gauge shows whether you're too slow, in the
window, or too fast for that size. Drops are marked with a DROP sign and orange
flags at the lip. Pop just before the lip to fly them, or roll off.

Under **settings → feel** you can pick **real** (no in-air steering assist,
stricter landings, twitchy rails), **balanced**, or **arcade**. **Shuffle
outfit** gives you a new jacket, pants, headwear and goggles; your friends see
it too.

## Playing with friends

1. Click **start a party**. You get a four-letter code and an invite link.
2. Send the link to your friends. Opening it joins your party (they can also
   click **join a party** and type the code).
3. The host picks the course (on the lift ticket) and hits **race!** to put
   everyone on the start line. **drop in** lets anyone ride on their own while
   they wait.

Parties are peer-to-peer. Browsers connect to each other directly (WebRTC), and
public Nostr relays are only used to find each other, through
[Trystero](https://github.com/dmotz/trystero). There's no game server to run.
The catch: some strict school, office or hotel networks block direct
connections. If a friend can't connect, try a phone hotspot or home Wi-Fi.

Parties work best with up to about 8 riders.

## Put it online (free, GitHub Pages)

1. Push this folder to a GitHub repository.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, pick **Deploy from a branch**, branch
   `main`, folder `/ (root)`, and save.
4. After a minute the game is live at
   `https://<your-username>.github.io/<repo-name>/`. Send that link to your
   friends.

There's no build step. It's plain HTML, CSS and JavaScript modules, so any
static host works (Netlify, Cloudflare Pages, itch.io as an HTML game).

## Run it on your computer

Browsers won't load JavaScript modules from `file://`, so serve the folder:

```bash
python3 -m http.server 8080
```

Then open http://localhost:8080. To test a party alone, open two tabs with
`?net=local` added to the address. They'll find each other without the
internet.

## Tests

The engine and course generator are plain JavaScript with no browser needed:

```bash
npm test
```

That's Node's built-in test runner (Node 18+). Nothing to install.

## What's where

```
index.html            page + import map
src/main.js           app flow: menus, countdown, runs, parties
src/game.js           scene, riders, fixed-step loop, camera hookup
src/engine/           the physics: rider, poses, ragdoll, courses, tricks, bot
src/render/           ink & paper look: terrain, trees, sky, rider model, outlines
src/ui/               paper menus and the in-run HUD
src/net/              party codes and syncing riders
src/audio.js          procedural sound (no audio files)
docs/PHYSICS.md       the riding model and its sources
vendor/               three.js and Trystero (MIT)
fonts/                Shantell Sans (SIL Open Font License)
```

## Credits

- [three.js](https://threejs.org) (MIT) for WebGL.
- [Trystero](https://github.com/dmotz/trystero) (MIT) for serverless
  peer-to-peer rooms.
- [Shantell Sans](https://github.com/arrowtype/shantell-sans) by Shantell
  Martin and Arrow Type (SIL Open Font License 1.1).

All models, textures, sounds and art are made in code for this game.
