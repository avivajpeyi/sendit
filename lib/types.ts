// Core domain types shared across pose detection, hold detection, dynamics,
// and crux analysis. MediaPipe Pose Landmarker outputs 33 landmarks per
// frame in normalized image coordinates (x, y in [0,1], origin top-left,
// y increasing downward); z is roughly hip-depth-relative and not metric.

export interface Point2D {
  x: number;
  y: number;
}

export interface Landmark extends Point2D {
  z: number;
  visibility: number;
}

export const POSE_LANDMARKS = {
  LEFT_SHOULDER: 11,
  RIGHT_SHOULDER: 12,
  LEFT_ELBOW: 13,
  RIGHT_ELBOW: 14,
  LEFT_WRIST: 15,
  RIGHT_WRIST: 16,
  LEFT_HIP: 23,
  RIGHT_HIP: 24,
  LEFT_KNEE: 25,
  RIGHT_KNEE: 26,
  LEFT_ANKLE: 27,
  RIGHT_ANKLE: 28,
  LEFT_FOOT_INDEX: 31,
  RIGHT_FOOT_INDEX: 32,
} as const;

// Bone pairs used to draw the skeleton overlay.
export const SKELETON_EDGES: ReadonlyArray<[number, number]> = [
  [POSE_LANDMARKS.LEFT_SHOULDER, POSE_LANDMARKS.RIGHT_SHOULDER],
  [POSE_LANDMARKS.LEFT_SHOULDER, POSE_LANDMARKS.LEFT_ELBOW],
  [POSE_LANDMARKS.LEFT_ELBOW, POSE_LANDMARKS.LEFT_WRIST],
  [POSE_LANDMARKS.RIGHT_SHOULDER, POSE_LANDMARKS.RIGHT_ELBOW],
  [POSE_LANDMARKS.RIGHT_ELBOW, POSE_LANDMARKS.RIGHT_WRIST],
  [POSE_LANDMARKS.LEFT_SHOULDER, POSE_LANDMARKS.LEFT_HIP],
  [POSE_LANDMARKS.RIGHT_SHOULDER, POSE_LANDMARKS.RIGHT_HIP],
  [POSE_LANDMARKS.LEFT_HIP, POSE_LANDMARKS.RIGHT_HIP],
  [POSE_LANDMARKS.LEFT_HIP, POSE_LANDMARKS.LEFT_KNEE],
  [POSE_LANDMARKS.LEFT_KNEE, POSE_LANDMARKS.LEFT_ANKLE],
  [POSE_LANDMARKS.LEFT_ANKLE, POSE_LANDMARKS.LEFT_FOOT_INDEX],
  [POSE_LANDMARKS.RIGHT_HIP, POSE_LANDMARKS.RIGHT_KNEE],
  [POSE_LANDMARKS.RIGHT_KNEE, POSE_LANDMARKS.RIGHT_ANKLE],
  [POSE_LANDMARKS.RIGHT_ANKLE, POSE_LANDMARKS.RIGHT_FOOT_INDEX],
];

export type Limb = "leftHand" | "rightHand" | "leftFoot" | "rightFoot";

export const LIMBS: readonly Limb[] = [
  "leftHand",
  "rightHand",
  "leftFoot",
  "rightFoot",
];

// Landmark used as the contact point for each limb when checking hold proximity.
export const LIMB_LANDMARK_INDEX: Record<Limb, number> = {
  leftHand: POSE_LANDMARKS.LEFT_WRIST,
  rightHand: POSE_LANDMARKS.RIGHT_WRIST,
  leftFoot: POSE_LANDMARKS.LEFT_FOOT_INDEX,
  rightFoot: POSE_LANDMARKS.RIGHT_FOOT_INDEX,
};

export interface PoseFrame {
  timestampMs: number;
  landmarks: Landmark[]; // length 33, normalized [0,1] image coords
}

export type HoldType = "hand" | "foot" | "start" | "top" | "crux";

export interface Hold {
  id: string;
  x: number; // normalized [0,1], image coords
  y: number;
  radius: number; // normalized, image coords
  type: HoldType;
  label?: string;
  source: "auto" | "manual";
}

export interface LimbContact {
  limb: Limb;
  holdId: string;
  startMs: number;
  endMs: number | null; // null while contact is ongoing
}

export interface DynamicsSample {
  timestampMs: number;
  com: Point2D;
  // Positive velocityY/accelerationY = moving UP the wall (image y decreasing).
  velocityY: number; // normalized units / s
  accelerationY: number; // normalized units / s^2
  speed: number; // normalized units / s, magnitude of full CoM velocity vector
}

export interface Move {
  index: number;
  limb: Limb;
  fromHoldId: string | null;
  toHoldId: string;
  startMs: number;
  endMs: number;
  description: string;
}

export type CruxReason =
  | "static-tension"
  | "max-extension"
  | "dyno"
  | "orientation-change";

export interface CruxCandidate {
  startMs: number;
  endMs: number;
  reasons: CruxReason[];
  score: number;
  description: string;
}

export interface AnalysisResult {
  poseFrames: PoseFrame[];
  holds: Hold[];
  contacts: LimbContact[];
  dynamics: DynamicsSample[];
  moves: Move[];
  cruxes: CruxCandidate[];
}
