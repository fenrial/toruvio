/* eslint-disable no-unused-vars */
import * as internals from "./webosEngineFsResolver.js";

export function createWebOsEngineFsResolverMethods01() {
  const { Platform, isWebOsCompanionServiceAvailable, ENGINEFS_KIND, isP2pEnabledForActiveProfile, getInfoHash, normalizeEngineFsState } =
    internals;

  return {
    supportsP2p() {
      if (Platform.isWebOS()) {
        return isWebOsCompanionServiceAvailable();
      }
      // The local dev server (npm run serve) exposes the bundled EngineFS
      // runtime on the same origin so torrent playback can be tested in a PC
      // browser. Real TV builds keep using the webOS companion service.
      return Platform.isBrowser();
    },
    isTorrentStream(stream = {}) {
      return Boolean(getInfoHash(stream));
    },
    canResolveStream(stream = {}) {
      return this.supportsP2p() && isP2pEnabledForActiveProfile() && Boolean(getInfoHash(stream));
    },
    getResolvedStreamState(stream = {}) {
      const state = normalizeEngineFsState(stream.engineFs || stream.raw?.engineFs || null);
      if (!state || state.kind !== ENGINEFS_KIND) {
        return null;
      }
      return state;
    }
  };
}
