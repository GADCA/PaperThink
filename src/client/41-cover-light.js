  const EDGE_PADDING = 12;
  const silhouettes = new WeakMap();
  const lightFrames = new WeakMap();

  function readSurface(element, pixelRatio) {
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;

    const kind = element.dataset.coverSurface;
    const style = getComputedStyle(element);
    const image = kind === 'emblem' ? element.querySelector('img') : null;
    const label = element.firstChild;
    let textOrigin;
    if (kind === 'ink' && label.nodeType === Node.TEXT_NODE) {
      const range = document.createRange();
      range.selectNode(label);
      textOrigin = {
        x: range.getBoundingClientRect().left - rect.left,
        y: element.querySelector('.pr-cover-baseline').getBoundingClientRect().top - rect.top,
      };
    }

    const font = style.fontSize + ' ' + style.fontFamily;
    const fontReady = !textOrigin || !document.fonts || document.fonts.check(font, label.data);
    const key = [
      rect.width, rect.height, pixelRatio, style.borderTopLeftRadius, font,
      style.webkitTextStrokeWidth, textOrigin?.x, textOrigin?.y,
      label?.data, fontReady, image?.currentSrc, image?.naturalWidth,
    ].join('|');
    return { rect, kind, style, image, label, font, textOrigin, fontReady, key };
  }

  function rasterizeSurface(surface, scale) {
    const { rect, style, image, label, font, textOrigin, fontReady, kind } = surface;
    if (!fontReady || (kind === 'emblem' && !image?.naturalWidth)) return null;

    const canvas = document.createElement('canvas');
    const cssWidth = rect.width + 2 * EDGE_PADDING;
    const cssHeight = rect.height + 2 * EDGE_PADDING;
    canvas.width = Math.ceil(cssWidth * scale);
    canvas.height = Math.ceil(cssHeight * scale);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    const scaleX = canvas.width / cssWidth;
    const scaleY = canvas.height / cssHeight;
    context.setTransform(scaleX, 0, 0, scaleY, EDGE_PADDING * scaleX, EDGE_PADDING * scaleY);
    if (image) {
      context.drawImage(image, 0, 0, rect.width, rect.height);
    } else if (textOrigin) {
      context.font = font;
      context.textBaseline = 'alphabetic';
      context.textAlign = 'left';
      context.fontKerning = 'normal';
      context.fillText(label.data, textOrigin.x, textOrigin.y);
      const stroke = parseFloat(style.webkitTextStrokeWidth);
      if (stroke > 0) {
        context.lineJoin = 'round';
        context.lineWidth = stroke;
        context.strokeText(label.data, textOrigin.x, textOrigin.y);
      }
    } else {
      context.roundRect(0, 0, rect.width, rect.height, parseFloat(style.borderTopLeftRadius));
      context.fill();
    }

    const { width, height } = canvas;
    const pixels = context.getImageData(0, 0, width, height).data;
    const alpha = Uint8Array.from({ length: width * height }, (_, index) => pixels[index * 4 + 3]);
    const edges = [];
    let left = width, top = height, right = 0, bottom = 0;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const at = y * width + x;
        if (alpha[at] < 128 || Math.min(alpha[at - 1], alpha[at + 1], alpha[at - width], alpha[at + width]) >= 128) continue;

        // A Sobel gradient of the alpha mask yields the outward contour normal.
        const nx = alpha[at - width - 1] + 2 * alpha[at - 1] + alpha[at + width - 1]
          - alpha[at - width + 1] - 2 * alpha[at + 1] - alpha[at + width + 1];
        const ny = alpha[at - width - 1] + 2 * alpha[at - width] + alpha[at - width + 1]
          - alpha[at + width - 1] - 2 * alpha[at + width] - alpha[at + width + 1];
        const magnitude = Math.hypot(nx, ny);
        if (!magnitude) continue;
        edges.push({ x, y, at, nx: nx / magnitude, ny: ny / magnitude });
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
    }
    return { width, height, scaleX, scaleY, alpha, edges, left, top, right, bottom, key: surface.key };
  }

  function edgeLight({ kind, style }, mask, lamps, reach) {
    const { width, height, scaleX, scaleY, alpha, edges, left, top, right, bottom } = mask;
    const result = new ImageData(width, height);
    const crest = new ImageData(width, height);
    const inset = kind === 'glass';
    const maxRadius = kind === 'ink' ? Math.min(6.4, .064 * parseFloat(style.fontSize)) : kind === 'emblem' ? 4.2 : 6.8;

    for (const lamp of lamps) {
      const x = lamp.x + EDGE_PADDING;
      const y = lamp.y + EDGE_PADDING;
      const nearestX = PR.util.clamp(x, left / scaleX, right / scaleX);
      const nearestY = PR.util.clamp(y, top / scaleY, bottom / scaleY);
      const near = Math.hypot(x - nearestX, y - nearestY);
      const far = Math.hypot(Math.max(Math.abs(x - left / scaleX), Math.abs(x - right / scaleX)),
        Math.max(Math.abs(y - top / scaleY), Math.abs(y - bottom / scaleY)));
      const range = Math.max(36, far - near);
      const exposure = new Float32Array(width * height);

      for (const point of edges) {
        const dx = x - point.x / scaleX;
        const dy = y - point.y / scaleY;
        const distance = Math.hypot(dx, dy);
        const incidence = (dx * point.nx + dy * point.ny) / Math.max(1, distance);
        if (incidence <= .13) continue;
        const facing = Math.sqrt((incidence - .13) / .87);
        const proximity = 1 - PR.util.clamp((distance - near) / range, 0, 1);
        const radius = (.54 + maxRadius * proximity ** 1.65) * facing * Math.sqrt(lamp.energy);
        const falloff = 1 / (1 + 2.25 * (distance / reach) ** 2);
        const intensity = (.14 + .86 * proximity ** .9) * facing * falloff * lamp.energy;
        const extendX = Math.ceil((radius + .5) * scaleX);
        const extendY = Math.ceil((radius + .5) * scaleY);
        for (let oy = -extendY; oy <= extendY; oy++) {
          for (let ox = -extendX; ox <= extendX; ox++) {
            const forward = ox * point.nx / scaleX + oy * point.ny / scaleY;
            if (inset ? forward > .2 : forward < -.55) continue;
            const at = point.at + oy * width + ox;
            const inside = alpha[at] / 255;
            if (!inset && inside > .75 && forward < 0) continue;
            const length = Math.hypot(ox / scaleX, oy / scaleY);
            const rolloff = PR.util.clamp((radius + .55 - length) / (radius * .45 + .65), 0, 1);
            const value = rolloff * intensity * (inset ? inside * .43 : (1 - .52 * inside));
            if (value > exposure[at]) exposure[at] = value;
          }
        }
      }

      const moon = lamp.kind === 'moon';
      const pearl = moon ? [231, 243, 255] : [255, 253, 242];
      const rim = inset ? pearl : moon ? [158, 200, 255] : [191, 221, 250];
      // Composite the two lights while the sun and moon cross-fade.
      for (let index = 0; index < exposure.length; index++) {
        const light = exposure[index];
        if (light < .006) continue;
        const at = index * 4;
        const cap = Math.min(1, light * 1.26);
        const flash = Math.min(1, light * 1.1);
        const white = Math.min(1, light * 1.3);
        const priorCap = result.data[at + 3] / 255 * (1 - cap);
        const priorFlash = crest.data[at + 3] / 255 * (1 - flash);
        for (let channel = 0; channel < 3; channel++) {
          const color = rim[channel] + (pearl[channel] - rim[channel]) * white;
          result.data[at + channel] = (color * cap + result.data[at + channel] * priorCap) / (cap + priorCap);
          crest.data[at + channel] = (pearl[channel] * flash + crest.data[at + channel] * priorFlash) / (flash + priorFlash);
        }
        result.data[at + 3] = 255 * (cap + priorCap);
        crest.data[at + 3] = 255 * (flash + priorFlash);
      }
    }
    return [result, crest];
  }

  function paintSurface(element, lamps, reach, scale) {
    const canvases = Array.from(element.querySelectorAll('.pr-cover-edge'));
    if (!canvases.length) return;
    const surface = readSurface(element, scale);
    if (!surface) return;
    let mask = silhouettes.get(element);
    if (mask?.key !== surface.key) {
      mask = rasterizeSurface(surface, scale);
      if (!mask) return;
      silhouettes.set(element, mask);
    }
    if (!mask.edges.length) return;

    const { rect } = surface;
    const localLamps = lamps.map(lamp => ({
      ...lamp,
      x: Math.round((lamp.x - rect.left) * 2) / 2,
      y: Math.round((lamp.y - rect.top) * 2) / 2,
      energy: Math.round(lamp.energy * 255) / 255,
    }));
    const signature = [surface.key, Math.round(reach), ...localLamps.flatMap(light => [
      light.kind, light.x, light.y, light.energy,
    ])].join('|');
    const previous = lightFrames.get(element);
    if (previous?.signature === signature && canvases.every((canvas, index) => canvas === previous.canvases[index])) return;

    const frames = edgeLight(surface, mask, localLamps, reach);
    const dominant = localLamps.reduce((strongest, lamp) => !strongest || lamp.energy > strongest.energy ? lamp : strongest, null);
    // Travel along the contour away from the light. The animated layer is
    // transparent everywhere that the static contour received no light.
    if (dominant) {
      const awayX = rect.width / 2 - dominant.x;
      const awayY = rect.height / 2 - dominant.y;
      element.style.setProperty('--pr-edge-flow-angle', Math.atan2(awayX, -awayY) + 'rad');
    }
    canvases.forEach((canvas, index) => {
      canvas.width = mask.width;
      canvas.height = mask.height;
      canvas.getContext('2d')?.putImageData(frames[index], 0, 0);
    });
    lightFrames.set(element, { signature, canvases });

    if (surface.kind === 'emblem') {
      let castX = 0, castY = 0;
      for (const lamp of localLamps) {
        const dx = rect.width / 2 - lamp.x;
        const dy = rect.height / 2 - lamp.y;
        const offset = 4 * lamp.energy / Math.max(1, Math.hypot(dx, dy));
        castX += dx * offset;
        castY += dy * offset;
      }
      element.style.setProperty('--pr-emblem-cast', castX + 'px ' + castY + 'px');
    }
  }

  PR.paintCoverEdges = function (landing) {
    if (!landing?.isConnected || !window.CanvasRenderingContext2D) return;
    const sky = landing.querySelector('.pr-cover-scenery');
    if (!sky) return;
    const { left, top, width, height } = sky.getBoundingClientRect();
    if (!width || !height) return;
    const reach = Math.hypot(width, height);
    const style = getComputedStyle(landing);
    // The scenic artwork already contains its sun or moon. Read the shared
    // light coordinates so the reflections also work without a CSS disc.
    const position = (property, size) => {
      const value = style.getPropertyValue(property).trim();
      const offset = parseFloat(value);
      return value.endsWith('%') ? offset * size / 100 : offset;
    };
    const lamps = ['sun', 'moon'].flatMap(kind => {
      const variable = '--pr-cover-' + kind;
      const energy = Number(style.getPropertyValue(variable));
      const x = left + position(variable + '-x', width);
      const y = top + position(variable + '-y', height);
      return energy >= .01 && Number.isFinite(x) && Number.isFinite(y) ? [{ kind, x, y, energy }] : [];
    });
    const scale = PR.util.clamp(window.devicePixelRatio, 1.4, 1.8);
    for (const element of landing.querySelectorAll('[data-cover-surface]')) {
      paintSurface(element, lamps, reach, scale);
    }
  };

  PR.CoverEdge = function CoverEdge() {
    return h(React.Fragment, null,
      h('canvas', { className: 'pr-cover-edge', 'aria-hidden': 'true' }),
      h('canvas', { className: 'pr-cover-edge pr-cover-edge-crest', 'aria-hidden': 'true' }),
    );
  };
