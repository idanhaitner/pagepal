// Shared geometry for the launch film: the capture viewport and the rects measured in it.

/** CSS px in the 1920x1080 capture viewport. */
export type Rect = { x: number; y: number; w: number; h: number };

export const VIEW = { w: 1920, h: 1080 } as const;
