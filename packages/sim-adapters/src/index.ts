export * from "./types.js";
export {
  CANONICAL_TRACKS,
  generateFallbackSpline,
  getTracksForSim,
  pointsToSvgPath,
  sampleTrackPoint,
  type TrackSplineInput,
} from "./catalog/tracks.js";
export { CANONICAL_CARS, getCarsForSim } from "./catalog/cars.js";
export {
  acAdapter,
  buildContentManagerJoinUri,
  generateAcEntryListIni,
  generateAcRaceIni,
  generateAcServerCfgIni,
  generateAssettoServerExtraCfgYml,
  sanitizeIniValue,
} from "./adapters/ac.js";
export {
  accAdapter,
  generateAccBroadcastingJson,
  generateAccEventJson,
  type AccEventConfig,
} from "./adapters/acc.js";
export { iracingAdapter, type IRacingAdapter } from "./adapters/iracing.js";
export { ams2Adapter, type Ams2Adapter } from "./adapters/ams2.js";
export { rf2Adapter, type Rf2Adapter } from "./adapters/rf2.js";
export { lmuAdapter, type LmuAdapter } from "./adapters/lmu.js";
export { acEvoAdapter, type AcEvoAdapter } from "./adapters/ac-evo.js";
export { SimAdapterRegistry, defaultSimAdapterRegistry } from "./registry.js";
