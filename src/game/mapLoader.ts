import { EdgeSegment, LoadedMap, Marker, Vector2Like } from './types';

function requireElement<T extends Element>(
  root: ParentNode,
  selector: string,
  message: string
): T {
  const element = root.querySelector<T>(selector);

  if (!element) {
    throw new Error(message);
  }

  return element;
}

function parseViewBox(svg: SVGSVGElement) {
  const viewBox = svg.viewBox.baseVal;

  if (!viewBox || viewBox.width === 0 || viewBox.height === 0) {
    throw new Error('SVG map needs a non-empty viewBox.');
  }

  return {
    width: viewBox.width,
    height: viewBox.height
  };
}

function toNumber(value: string | null, fallback = 0) {
  return value === null ? fallback : Number.parseFloat(value);
}

function parseThickness(element: Element, fallback = 3) {
  const dataThickness = element.getAttribute('data-thickness');
  if (dataThickness) {
    return toNumber(dataThickness, fallback);
  }

  const strokeWidth = element.getAttribute('stroke-width');
  if (strokeWidth) {
    return toNumber(strokeWidth, fallback);
  }

  const style = element.getAttribute('style');
  if (style) {
    const match = style.match(/stroke-width\s*:\s*([0-9.]+)/i);
    if (match) {
      return Number.parseFloat(match[1]);
    }
  }

  return fallback;
}

function parseCircleLike(element: Element): Marker {
  const id = element.id;
  const tagName = element.tagName.toLowerCase();

  if (tagName === 'circle') {
    return {
      id,
      position: {
        x: toNumber(element.getAttribute('cx')),
        y: toNumber(element.getAttribute('cy'))
      },
      radius: toNumber(element.getAttribute('r'), 3)
    };
  }

  if (tagName === 'ellipse') {
    return {
      id,
      position: {
        x: toNumber(element.getAttribute('cx')),
        y: toNumber(element.getAttribute('cy'))
      },
      radius: Math.max(
        toNumber(element.getAttribute('rx'), 3),
        toNumber(element.getAttribute('ry'), 3)
      )
    };
  }

  if (tagName === 'rect') {
    const x = toNumber(element.getAttribute('x'));
    const y = toNumber(element.getAttribute('y'));
    const width = toNumber(element.getAttribute('width'), 6);
    const height = toNumber(element.getAttribute('height'), 6);

    return {
      id,
      position: {
        x: x + width / 2,
        y: y + height / 2
      },
      radius: Math.max(width, height) / 2
    };
  }

  throw new Error(`Unsupported marker element for ${id}: ${tagName}`);
}

function parsePoints(value: string | null): Vector2Like[] {
  if (!value) {
    return [];
  }

  return value
    .trim()
    .split(/\s+/)
    .map((pair) => pair.split(',').map(Number.parseFloat))
    .filter((pair) => pair.length === 2 && pair.every(Number.isFinite))
    .map(([x, y]) => ({ x, y }));
}

function parseBoardShape(svg: SVGSVGElement): Vector2Like[] {
  const polygon = requireElement<SVGPolygonElement>(
    svg,
    '#board-shape',
    'SVG map needs a polygon with id="board-shape".'
  );
  const points = parsePoints(polygon.getAttribute('points'));

  if (points.length < 3) {
    throw new Error('board-shape must have at least 3 points.');
  }

  return points;
}

function parseEdgeSegments(svg: SVGSVGElement): EdgeSegment[] {
  const segments: EdgeSegment[] = [];

  svg.querySelectorAll<SVGLineElement>('[id^="edge-"], [id^="wall-"]').forEach((line) => {
    const tagName = line.tagName.toLowerCase();
    const thickness = parseThickness(line, 3);

    if (tagName === 'line') {
      segments.push({
        id: line.id,
        start: {
          x: toNumber(line.getAttribute('x1')),
          y: toNumber(line.getAttribute('y1'))
        },
        end: {
          x: toNumber(line.getAttribute('x2')),
          y: toNumber(line.getAttribute('y2'))
        },
        thickness
      });

      return;
    }

    if (tagName === 'polyline' || tagName === 'polygon') {
      const points = parsePoints(line.getAttribute('points'));

      for (let index = 0; index < points.length - 1; index += 1) {
        segments.push({
          id: `${line.id}-${index}`,
          start: points[index],
          end: points[index + 1],
          thickness
        });
      }

      if (tagName === 'polygon' && points.length > 2) {
        segments.push({
          id: `${line.id}-close`,
          start: points.at(-1)!,
          end: points[0],
          thickness
        });
      }
    }
  });

  return segments;
}

async function readSvg(url: string) {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to load map at ${url}`);
  }

  return response.text();
}

export async function loadMap(url: string, name: string): Promise<LoadedMap> {
  const text = await readSvg(url);
  const parser = new DOMParser();
  const document = parser.parseFromString(text, 'image/svg+xml');
  const svg = requireElement<SVGSVGElement>(
    document,
    'svg',
    `SVG map at ${url} is missing a root <svg> element.`
  );

  const start = parseCircleLike(
    requireElement(svg, '#start', `SVG map ${name} needs an element with id="start".`)
  );
  const goal = parseCircleLike(
    requireElement(svg, '#goal', `SVG map ${name} needs an element with id="goal".`)
  );

  const checkpoints = Array.from(
    svg.querySelectorAll('[id^="checkpoint"]')
  ).map((element) => parseCircleLike(element));

  const holes = Array.from(svg.querySelectorAll('[id^="hole"]')).map((element) =>
    parseCircleLike(element)
  );

  return {
    id: url,
    name,
    viewBox: parseViewBox(svg),
    boardShape: parseBoardShape(svg),
    start,
    goal,
    checkpoints,
    holes,
    edges: parseEdgeSegments(svg)
  };
}
