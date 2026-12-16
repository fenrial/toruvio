/* eslint-disable no-unused-vars */
import * as internals from "./webosEngineFsResolver.js";

export function createWebOsEngineFsResolverMethods03() {
  const {
    Platform,
    isWebOsCompanionServiceAvailable,
    requestWebOsCompanionService,
    normalizeInfoHash,
    withTimeout,
    describeError,
    discoverLocalEngineFsBaseUrl,
    getCachedLocalEngineFsBaseUrl
  } = internals;

  return {
    async remove(infoHash, { timeoutMs = 5000 } = {}) {
      const normalizedInfoHash = normalizeInfoHash(infoHash);
      if (!normalizedInfoHash) {
        return { status: "unsupported" };
      }
      if (Platform.isBrowser()) {
        try {
          const baseUrl = getCachedLocalEngineFsBaseUrl() || (await discoverLocalEngineFsBaseUrl());
          if (!baseUrl) {
            return { status: "unavailable" };
          }
          const response = await withTimeout(
            fetch(`${baseUrl}/${encodeURIComponent(normalizedInfoHash)}/remove`, {
              method: "GET",
              cache: "no-store"
            }),
            Math.max(1000, Number(timeoutMs || 5000)),
            "EngineFS remove request timed out"
          );
          if (!response?.ok) {
            return { status: "error", detail: `EngineFS remove failed with HTTP ${response?.status || 0}` };
          }
          return { status: "success", payload: null };
        } catch (error) {
          return {
            status: "error",
            detail: describeError(error)
          };
        }
      }
      if (!Platform.isWebOS()) {
        return { status: "unsupported" };
      }
      if (!isWebOsCompanionServiceAvailable()) {
        return { status: "unavailable" };
      }
      try {
        const result = await withTimeout(
          requestWebOsCompanionService({
            method: "torrentRemove",
            parameters: {
              infoHash: normalizedInfoHash,
              timeoutMs
            }
          }),
          Math.max(1000, Number(timeoutMs || 5000) + 1000),
          "webOS EngineFS remove request timed out"
        );
        return result?.payload?.returnValue === false
          ? { status: "error", detail: result.payload.errorText || "" }
          : { status: "success", payload: result?.payload || null };
      } catch (error) {
        return {
          status: "error",
          detail: describeError(error)
        };
      }
    }
  };
}
