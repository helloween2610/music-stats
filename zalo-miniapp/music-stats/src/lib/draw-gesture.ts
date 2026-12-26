export type DrawPoint = { x: number; y: number };

function wrappedAngleDelta(current: number, previous: number) {
  let delta = current - previous;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  return delta;
}

export function recognizeDrawGesture(points: DrawPoint[]): 'draw_c' | 'draw_o' | 'draw_s' | 'draw_p' | 'draw_z' | 'draw_b' | null {
  if (points.length < 8) return null;

  const sampled: DrawPoint[] = [];
  for (const point of points) {
    const previous = sampled[sampled.length - 1];
    if (!previous || Math.hypot(point.x - previous.x, point.y - previous.y) >= 3) sampled.push(point);
  }
  if (sampled.length < 8) return null;

  const xs = sampled.map(point => point.x);
  const ys = sampled.map(point => point.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const width = maxX - minX, height = maxY - minY;
  if (width < 42 || height < 42) return null;
  const aspect = width / height;
  if (aspect < .4 || aspect > 2.5) return null;

  let length = 0;
  for (let index = 1; index < sampled.length; index += 1) {
    length += Math.hypot(sampled[index].x - sampled[index - 1].x, sampled[index].y - sampled[index - 1].y);
  }
  const diagonal = Math.hypot(width, height);
  if (length < diagonal * 1.35) return null;

  const start = sampled[0];
  const end = sampled[sampled.length - 1];
  const topToBottom = start.y <= end.y ? sampled : [...sampled].reverse();
  const top = topToBottom[0];
  const bottom = topToBottom[topToBottom.length - 1];
  let verticalTravel = 0;
  for (let index = 1; index < topToBottom.length; index += 1) {
    verticalTravel += Math.abs(topToBottom[index].y - topToBottom[index - 1].y);
  }
  const topHalfMinX = Math.min(...topToBottom.filter(point => point.y <= minY + height * .45).map(point => point.x));
  const bottomHalfMaxX = Math.max(...topToBottom.filter(point => point.y >= minY + height * .55).map(point => point.x));
  const topBand = topToBottom.filter(point => point.y <= minY + height * .28);
  const bottomBand = topToBottom.filter(point => point.y >= minY + height * .72);
  if (
    length >= diagonal * 1.85
    && top.x <= minX + width * .3
    && bottom.x >= minX + width * .7
    && top.y <= minY + height * .2
    && bottom.y >= minY + height * .8
    && Math.max(...topBand.map(point => point.x)) >= minX + width * .82
    && Math.min(...bottomBand.map(point => point.x)) <= minX + width * .18
  ) return 'draw_z';

  const leftStem = sampled.filter(point => point.x <= minX + width * .32);
  const stemHeight = leftStem.length
    ? Math.max(...leftStem.map(point => point.y)) - Math.min(...leftStem.map(point => point.y))
    : 0;
  const upperRight = sampled.some(point => point.x >= minX + width * .75 && point.y <= minY + height * .47);
  const lowerRight = sampled.some(point => point.x >= minX + width * .75 && point.y >= minY + height * .53);
  const middleReturnsLeft = sampled.some(point => point.x <= minX + width * .35 && Math.abs(point.y - (minY + height * .5)) <= height * .16);
  if (
    aspect <= 1.35
    && length >= diagonal * 2.15
    && start.x <= minX + width * .35
    && end.x <= minX + width * .35
    && Math.max(start.y, end.y) >= minY + height * .82
    && stemHeight >= height * .82
    && upperRight
    && lowerRight
    && middleReturnsLeft
  ) return 'draw_b';

  if (
    length >= diagonal * 1.5
    && (bottom.y - top.y) / Math.max(verticalTravel, 1) >= .52
    && top.x >= minX + width * .62
    && bottom.x <= minX + width * .38
    && topHalfMinX <= minX + width * .32
    && bottomHalfMaxX >= minX + width * .68
  ) return 'draw_s';

  const bottomEndpoint = start.y >= end.y ? start : end;
  const otherEndpoint = bottomEndpoint === start ? end : start;
  const lowerStroke = sampled.filter(point => point.y >= minY + height * .65);
  const lowerMaxX = lowerStroke.length ? Math.max(...lowerStroke.map(point => point.x)) : maxX;
  if (
    aspect <= 1.45
    && length >= diagonal * 1.65
    && bottomEndpoint.y >= minY + height * .78
    && bottomEndpoint.x <= minX + width * .38
    && otherEndpoint.x <= minX + width * .45
    && otherEndpoint.y <= minY + height * .62
    && stemHeight >= height * .76
    && sampled.some(point => point.x >= minX + width * .78 && point.y <= minY + height * .58)
    && lowerMaxX <= minX + width * .48
  ) return 'draw_p';

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  const minimumRadius = diagonal * .12;
  let previousAngle: number | null = null;
  let signedSweep = 0;
  let absoluteSweep = 0;
  for (const point of sampled) {
    if (Math.hypot(point.x - centerX, point.y - centerY) < minimumRadius) continue;
    const angle = Math.atan2(point.y - centerY, point.x - centerX);
    if (previousAngle !== null) {
      const delta = wrappedAngleDelta(angle, previousAngle);
      signedSweep += delta;
      absoluteSweep += Math.abs(delta);
    }
    previousAngle = angle;
  }
  if (absoluteSweep < 3.5 || Math.abs(signedSweep) / absoluteSweep < .68) return null;

  const endpointDistance = Math.hypot(end.x - start.x, end.y - start.y);
  if (endpointDistance <= diagonal * .4 && Math.abs(signedSweep) >= 4.7 && length >= diagonal * 1.85) {
    return 'draw_o';
  }

  const openingX = minX + width * .55;
  if (
    Math.abs(signedSweep) >= 3.5
    && endpointDistance >= diagonal * .42
    && start.x >= openingX
    && end.x >= openingX
    && Math.abs(start.y - end.y) >= height * .45
  ) return 'draw_c';

  return null;
}
