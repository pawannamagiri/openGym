# TalktoFit web player

The four TypeScript source files are from [TalktoFit v2.0.0](https://github.com/cihataykas/talktofit-3d-exercises/tree/f28f0b3bc43bdb826dd366a48aceba1b00261d20/web/src/player).
Local changes in `index.ts` support keyboard rotation, release the WebGL context on close
and handle a failed skin download after closing a player. `asset.ts` rejects redirects and
invalid equipment or rig filenames.
The app loads this module on demand. The declarations in `player.d.ts` describe only the API it uses.
The vendor sources are typechecked separately with upstream-compatible options.

[MIT notices](../../public/licenses/talktofit.txt) accompany the app, including Three.js and gym3d.
The motion data is a separate, read-only mount. See [the integration guide](../../../docs/TALKTOFIT.md).
