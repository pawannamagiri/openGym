# 3D exercise demos on the web

Open **Library → 3D** to search all 680 TalktoFit movements by English name, muscle or
your own saved exercise name.
Select an exercise, drag the model to rotate, or focus the model and use the left and right arrow keys.
Pause, scrub through a repetition, or tap **0.5×** for half speed.
Pick a muscle on the model or use the buttons below it.
Under **Common mistakes**, pick a cue and switch between **Correct form** and **Mistake**.
Demos start paused when the device requests reduced motion.

The default figure follows your openGym preferences. Changing it inside the viewer only
changes the demo. The labels for the controls use openGym's language. Exercise titles and the
specific mistake descriptions come from TalktoFit in English.

Exercises with a matching demo carry a **3D** badge in the library. They also have a **View in 3D**
button on the exercise sheet and a **3D** shortcut during a workout when animations are on.
The viewer needs WebGL 2. If the data or renderer is unavailable, a linked exercise can still show
its original openGym media. The 3D gallery offers a retry if the catalogue cannot be reached.

## Adding a demo to a plan

- **Add to my plan** opens the routine picker for an existing openGym exercise. The button
  shows the exercise name so you can check the match.
- For one of the 251 movements without a matching catalogue exercise, choose
  **Create custom exercise**. This saves an editable exercise in your library and opens
  the routine picker. Closing the picker leaves the new exercise available for later.
- If you have already saved that movement on your iPhone, sync the same profile to use it
  here. The gallery shows your edited name together with the original demo title. You can
  search for either. Adding it to another routine reuses the saved exercise.
- Viewing a demo never creates an exercise. After deleting one, choose **Recreate custom exercise**
  to save a fresh entry with the original defaults. A movement merged into another exercise
  stays out of the picker.

## Self-hosting

1. Follow [openGym's setup](SELF_HOSTING.md) to configure the server and create `.env`.
2. Choose a **new, absolute path** on the Docker host, outside this checkout. From the repository
   root, run the following command with your chosen path.

   ```sh
   scripts/talktofit/prepare.sh /absolute/path/to/new/talktofit-v2
   ```

3. Add the same path to `.env`.

   ```dotenv
   TALKTOFIT_DATA=/absolute/path/to/new/talktofit-v2
   ```

4. Build and start the fork with the read-only data mount.

   ```sh
   docker compose -f docker-compose.yml -f docker-compose.talktofit.yml up -d --build
   ```

The preparation script downloads [TalktoFit v2.0.0](https://github.com/cihataykas/talktofit-3d-exercises/tree/f28f0b3bc43bdb826dd366a48aceba1b00261d20),
checks the pinned commit and stages roughly 296 MiB of data plus its licence and provenance.
The web app requests only files served under `./talktofit/v2/` on the openGym origin. At the
site root, `/talktofit/v2/catalog.json` should return JSON. With `BASE_PATH=/gym`, check
`/gym/talktofit/v2/catalog.json`. A missing mount returns 404. No runtime CDN is needed.
Keep the staged data immutable. A release with different files needs a new URL version, as
the service worker retains viewed media across app updates.

## Using the demos offline

On [HTTPS](SELF_HOSTING_HTTPS.md), the service worker keeps viewed demos locally. To take a plan
to the gym, open **Library → 3D → Your plan**, pick a figure, and choose **Save 3D demos offline**.
Wait for **Saved** before disconnecting. This includes linked catalogue exercises and saved
custom 3D exercises in routines and the active workout for the selected figure. You can repeat
it after changing the plan or switching figures.
The save button appears once a service worker controls the page. Reload after the initial install
if needed.

The regular media cache is shared, bounded to about 150 MiB and subject to browser storage limits.
A large library or clearing site data can evict earlier downloads. An unviewed, unsaved demo needs a
connection. Saving demos never uploads or modifies a plan.

## Exercise identities and verification

The [shared map](../frontend/src/lib/talktofit-map.json) links 452 canonical openGym IDs to
429 distinct TalktoFit demo slugs. The links were reviewed using exercise names, equipment,
movement variants and targeted muscles. Several catalogue entries can share a demonstration.
An exercise's exact setup may vary from the demo. Original instructions, logged exercises,
sets, weights and progression keep their existing IDs. Imported drawing aliases resolve to their
canonical exercise. Ordinary custom exercises and uncertain matches keep their original media.

The [custom exercise manifest](../frontend/src/lib/talktofit-custom.json) covers the other
251 movement slugs. The web and native clients use the same `custom_ttf_<slug>` IDs. Only the
listed slugs qualify. Each entry specifies equipment (`eq`), body part (`bp`), target muscle
(`tg`) and default logging mode (`mode`). Creation saves `mode`, `custom: true`, `mv: 2` and
`primaries: [tg]` on the custom record. The web picker reads `hd: true` for timed holds,
`ds: true` for distance, and `bp: "cardio"` for cardio. Existing routine prescriptions remain
unchanged.

The [player source](../frontend/vendor/talktofit) is bundled locally and loaded on demand.
Normal frontend tests use small fixtures. Set `TALKTOFIT_DATA` for the check against the real
catalogue, all 1,360 clips, the rigged poses and every referenced asset.

```sh
cd frontend
npm ci --ignore-scripts
npm run typecheck
TALKTOFIT_DATA=/absolute/path/to/new/talktofit-v2 npm exec -- vitest run src/lib/talktofit.test.js src/components/Exercise3D.test.jsx src/lib/sw-media.test.js
npm run build
```

See the [licence notices](../NOTICE.md#3d-exercise-demos) for the player, data and equipment.
