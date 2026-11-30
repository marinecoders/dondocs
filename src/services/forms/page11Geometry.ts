import type { BoxBoundary } from '@/services/pdf/extractFormFields';

// Box boundaries: { left, top, width, height }
// Defined using tools/box-editor.html
export const page11Boxes = {
  name:            { name: 'name', left: 35, top: 141, width: 395, height: 19 },  // 1 - left aligned
  edipi:           { name: 'edipi', left: 434, top: 141, width: 142, height: 19 },  // 2 - centered
  box11:           { name: 'box11', left: 336, top: 90, width: 51, height: 16 },  // 3 - centered
  remarks:         { name: 'remarks', left: 35, top: 558, width: 261, height: 400 },  // 4
  remarksRight:    { name: 'remarksRight', left: 315, top: 558, width: 261, height: 400 },  // 5
} satisfies Record<string, BoxBoundary>;
