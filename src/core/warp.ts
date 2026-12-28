import type { CV, Mat } from './cv.ts';
import { withMats } from './cv.ts';
import { outputSize, scaleQuad } from './geometry.ts';
import type { Quad, Rotation } from './types.ts';

/**
 * Straightens the page inside `corners` into a new RGBA Mat, which the caller must delete.
 * The source is only read. `maxSide` limits the output for previews and compressed exports.
 */
export function warpDocument(cv: CV, source: Mat, corners: Quad, rotation: Rotation, maxSide = Infinity): Mat {
  return withMats((track) => {
    const native = outputSize(corners, source.cols, source.rows);
    const { width, height } = outputSize(corners, source.cols, source.rows, maxSide);

    // Shrink with area averaging first: sampling a large photo directly would alias fine print.
    let input = source;
    let quad = corners;
    const shrink = width / native.width;
    if (shrink < 0.7) {
      input = track(new cv.Mat());
      cv.resize(source, input, new cv.Size(Math.max(1, Math.round(source.cols * shrink)), Math.max(1, Math.round(source.rows * shrink))), 0, 0, cv.INTER_AREA);
      quad = scaleQuad(corners, input.cols / source.cols, input.rows / source.rows);
    }
    const from = track(cv.matFromArray(4, 1, cv.CV_32FC2, quad.flatMap((p) => [p.x, p.y])));
    const to = track(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width, 0, width, height, 0, height]));
    const homography = track(cv.getPerspectiveTransform(from, to));
    const flat = new cv.Mat();
    try {
      cv.warpPerspective(input, flat, homography, new cv.Size(width, height), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
      if (rotation === 0) return flat;
      const turned = new cv.Mat();
      cv.rotate(flat, turned, { 90: cv.ROTATE_90_CLOCKWISE, 180: cv.ROTATE_180, 270: cv.ROTATE_90_COUNTERCLOCKWISE }[rotation]);
      flat.delete();
      return turned;
    } catch (error) {
      if (!flat.isDeleted()) flat.delete();
      throw error;
    }
  });
}
