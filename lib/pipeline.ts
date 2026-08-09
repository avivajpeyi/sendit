import type { AnalysisResult, Hold, PoseFrame } from "./types";
import { detectLimbHoldContacts } from "./holdDetection";
import { computeDynamics } from "./dynamics";
import { buildMoveTimeline } from "./moves";
import { analyzeCrux } from "./cruxAnalysis";

/** Recomputes the full derived-analysis chain whenever pose frames or holds change. */
export function runAnalysisPipeline(poseFrames: PoseFrame[], holds: Hold[]): AnalysisResult {
  const contacts = detectLimbHoldContacts(poseFrames, holds);
  const dynamics = computeDynamics(poseFrames);
  const moves = buildMoveTimeline(contacts, holds);
  const cruxes = analyzeCrux(poseFrames, dynamics);
  return { poseFrames, holds, contacts, dynamics, moves, cruxes };
}
