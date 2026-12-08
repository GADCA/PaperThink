  // Each group is a soft ellipse in artwork coordinates, followed by full-lap
  // travel, seconds per lap, and phase. The offset within a group is uniform.
  const scenes = {
    dawn: [
      [.31, .16, .69, .24, .075, -.012, 166, -.08],
      [.54, .63, .79, .19, .128, -.014, 146, .02],
      [.61, .83, .80, .22, .184, -.032, 128, .14],
    ],
    morning: [
      [.51, .10, .74, .29, .074, -.016, 174, -.11],
      [.13, .72, .42, .28, .125, -.018, 148, .09],
      [.88, .55, .48, .69, .168, -.023, 126, -.12],
    ],
    day: [
      [.30, .22, .61, .29, .079, -.017, 168, .21],
      [.84, .17, .58, .39, .139, -.030, 144, -.03],
      [.29, .83, .74, .38, .204, -.030, 127, .08],
    ],
    dusk: [
      [.28, .14, .73, .31, .073, -.010, 172, .01],
      [.92, .37, .44, .42, .128, -.028, 147, .12],
      [.27, .82, .69, .33, .188, -.026, 128, -.07],
    ],
    night: [
      [.64, .89, .57, .22, .053, .010, 174, .08],
      [.28, .89, .55, .25, .088, .014, 151, -.13],
      [.12, 1.01, .58, .23, .126, .017, 135, .05],
    ],
  };
  const lightAnchors = {
    dawn: [.21, .47, .052, .072],
    dusk: [.78, .31, .046, .070],
  };
  const vertexSource = `
attribute vec2 a_uv;
varying highp vec2 v_uv;
void main() {
  v_uv = a_uv;
  gl_Position = vec4(2.0 * a_uv.x - 1.0, 1.0 - 2.0 * a_uv.y, 0.0, 1.0);
}`;
  const fragmentSource = `
precision highp float;
uniform sampler2D u_art;
uniform sampler2D u_diffuse;
uniform vec4 u_regions[3];
uniform vec2 u_travel[3];
uniform vec3 u_phase;
uniform vec4 u_anchor;
uniform float u_strength;
uniform float u_night;
uniform float u_time;
varying highp vec2 v_uv;

float earthEdge(vec2 uv) {
  return .68 + .25 * uv.x * uv.x;
}

float cloudMask(vec2 uv, vec4 region) {
  vec2 local = (uv - region.xy) / region.zw;
  return 1.0 - smoothstep(.14, 1.0, dot(local, local));
}

vec3 weights(vec2 uv) {
  vec3 weightsAtPoint = vec3(cloudMask(uv, u_regions[0]), cloudMask(uv, u_regions[1]), cloudMask(uv, u_regions[2]));
  float light = smoothstep(.66, 1.35, length((uv - u_anchor.xy) / u_anchor.zw));
  float ground = mix(1.0, smoothstep(.015, .074, uv.y - earthEdge(uv)), u_night);
  float total = dot(weightsAtPoint, vec3(1.0));
  return weightsAtPoint * light * ground * u_strength / max(1.0, total);
}

vec3 cloudDetail(vec2 uv, vec4 region, vec3 layer) {
  // Continue the motif just outside the illustration to avoid a fixed strip
  // at the border or a stretched line of clamped edge pixels as it drifts.
  vec2 overscan = max(max(-uv, uv - 1.0), 0.0);
  vec2 sampleAt = 1.0 - abs(1.0 - abs(uv));
  if (cloudMask(sampleAt, region) <= .001) return vec3(0.0);
  float edge = 1.0 - smoothstep(.018, .16, max(overscan.x, overscan.y));
  float alpha = dot(weights(sampleAt), layer) * edge;
  if (alpha <= .001) return vec3(0.0);
  return (texture2D(u_art, sampleAt).rgb - texture2D(u_diffuse, sampleAt).rgb) * alpha;
}

vec3 drift(vec2 uv, vec2 travel, float phase, vec4 region, vec3 layer) {
  vec3 primary = cloudDetail(uv - phase * travel, region, layer);
  // Both samples move at the same velocity. They overlap only around the
  // seam, where their weights and first derivatives agree on either side.
  float mixAtSeam = .5 * smoothstep(.40, .50, abs(phase));
  if (mixAtSeam <= 0.0) return primary;
  vec3 incoming = cloudDetail(uv - (phase - sign(phase)) * travel, region, layer);
  return mix(primary, incoming, mixAtSeam);
}

vec3 auroraFlow(vec2 uv, vec4 region, vec4 wind) {
  vec2 p = (uv - region.xy) / region.zw;
  float pulse = (u_time * 6.2831853 / wind.z) + wind.w;
  float mask = 1.0 - smoothstep(.28, 1.0, length(p));
  return vec3(mask * wind.xy * vec2(sin(pulse + .82 * p.y), cos(pulse + .65 * p.x)), mask);
}

void main() {
  vec2 uv = v_uv;
  vec3 original = texture2D(u_art, uv).rgb;
  float cloudCoverage = dot(weights(uv), vec3(1.0));
  vec3 background = mix(original, texture2D(u_diffuse, uv).rgb, cloudCoverage);
  if (u_night > .5 && uv.y < earthEdge(uv) - .015) {
    vec2 border = min(uv, 1.0 - uv);
    float sky = smoothstep(.015, .063, earthEdge(uv) - uv.y) *
      smoothstep(0.0, .035, min(border.x, border.y));
    vec3 aurora = auroraFlow(uv, vec4(.59, .10, .64, .31), vec4(.038, .023, 16.0, .5)) +
                  auroraFlow(uv, vec4(.96, .29, .45, .43), vec4(.061, .034, 12.0, 1.0));
    background = texture2D(u_art, uv + (sky / max(1.0, aurora.z)) * aurora.xy).rgb;
  }
  vec3 farClouds = drift(uv, u_travel[0], u_phase.x, u_regions[0], vec3(1.0, 0.0, 0.0));
  vec3 middleClouds = drift(uv, u_travel[1], u_phase.y, u_regions[1], vec3(0.0, 1.0, 0.0));
  vec3 nearClouds = drift(uv, u_travel[2], u_phase.z, u_regions[2], vec3(0.0, 0.0, 1.0));
  float groundClip = mix(1.0, smoothstep(-.006, .015, uv.y - earthEdge(uv)), u_night);
  gl_FragColor = vec4(background + groundClip * (farClouds + middleClouds + nearClouds), 1.0);
}`;

  function diffuseArtwork(image, art) {
    const canvas = document.createElement('canvas');
    const width = canvas.width = 144, height = canvas.height = 81;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.drawImage(image, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    const radius = art === 'night' ? 3 : art === 'morning' ? 7 : 5;
    const smoothed = new Float32Array(pixels.data.length);
    const clamp = (value, end) => Math.min(end - 1, Math.max(0, value));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let channel = 0; channel < 3; channel++) {
          let total = 0;
          for (let dx = -radius; dx <= radius; dx++) {
            total += pixels.data[(y * width + clamp(x + dx, width)) * 4 + channel];
          }
          smoothed[(y * width + x) * 4 + channel] = total / (2 * radius + 1);
        }
      }
    }
    for (let y = 0; y < height; y++) {
      // The clear column between morning cumulus banks supplies the local sky
      // colour, so a moving tower doesn't leave a second blurred silhouette.
      const clearSky = art === 'morning' ? [0, 1, 2].map(channel => {
        const samples = [];
        for (let x = 52; x <= 82; x++) samples.push(smoothed[(y * width + x) * 4 + channel]);
        samples.sort((a, b) => a - b);
        return samples[13];
      }) : null;
      for (let x = 0; x < width; x++) {
        const mix = clearSky ? .8 * Math.min(1, Math.abs(x / width - .48) * 3.7) : 0;
        for (let channel = 0; channel < 3; channel++) {
          let total = 0;
          for (let dy = -radius; dy <= radius; dy++) {
            total += smoothed[(clamp(y + dy, height) * width + x) * 4 + channel];
          }
          const blur = total / (2 * radius + 1);
          pixels.data[(y * width + x) * 4 + channel] = clearSky ? blur + mix * (clearSky[channel] - blur) : blur;
        }
      }
    }
    context.putImageData(pixels, 0, 0);
    return canvas;
  }

  function createCloudPainter(canvas, image, art) {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, failIfMajorPerformanceCaveat: true });
    if (!gl) return null;
    const diffuse = diffuseArtwork(image, art);
    if (!diffuse) return null;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }

    canvas.width = Math.min(image.naturalWidth, 1280, gl.getParameter(gl.MAX_VIEWPORT_DIMS)[0]);
    canvas.height = Math.round(canvas.width * image.naturalHeight / image.naturalWidth);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(program);
    const uniform = name => gl.getUniformLocation(program, name);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
    const vertex = gl.getAttribLocation(program, 'a_uv');
    gl.enableVertexAttribArray(vertex);
    gl.vertexAttribPointer(vertex, 2, gl.FLOAT, false, 0, 0);

    const textures = [image, diffuse].map((textureImage, index) => {
      const texture = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + index);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, textureImage);
      return texture;
    });
    gl.uniform1i(uniform('u_art'), 0);
    gl.uniform1i(uniform('u_diffuse'), 1);
    gl.uniform4fv(uniform('u_regions[0]'), scenes[art].flatMap(layer => layer.slice(0, 4)));
    gl.uniform2fv(uniform('u_travel[0]'), scenes[art].flatMap(layer => layer.slice(4, 6)));
    gl.uniform4fv(uniform('u_anchor'), lightAnchors[art] || [-2, -2, .01, .01]);
    gl.uniform1f(uniform('u_night'), art === 'night' ? 1 : 0);
    gl.uniform1f(uniform('u_strength'), art === 'morning' ? .99 : art === 'night' ? .76 : .87);
    const time = uniform('u_time');
    const phase = uniform('u_phase');
    const phases = new Float32Array(3);

    return {
      draw(seconds) {
        for (let index = 0; index < 3; index++) {
          const [, , , , , , period, offset] = scenes[art][index];
          const laps = (seconds / period) + offset;
          phases[index] = laps - Math.floor(laps + .5);
        }
        gl.uniform3fv(phase, phases);
        gl.uniform1f(time, seconds % 48);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      },
      dispose() {
        textures.forEach(texture => gl.deleteTexture(texture));
        gl.deleteBuffer(buffer);
        gl.deleteProgram(program);
      },
    };
  }

  PR.CoverClouds = React.memo(function CoverClouds({ art, imageRef }) {
    const canvasRef = React.useRef(null);
    React.useEffect(() => {
      if (typeof window.matchMedia !== 'function') return;
      const canvas = canvasRef.current;
      const image = imageRef.current;
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      let painter, frame, lastFrame, lastDrawAt;
      let elapsed = 0;

      function render(now) {
        if (lastFrame !== undefined) elapsed += Math.min(75, now - lastFrame);
        lastFrame = now;
        if (lastDrawAt === undefined || now - lastDrawAt >= 30) {
          painter.draw(elapsed / 1000);
          lastDrawAt = now;
        }
        frame = window.requestAnimationFrame(render);
      }
      function stop() {
        window.cancelAnimationFrame(frame);
        frame = lastFrame = lastDrawAt = undefined;
      }
      function refresh() {
        if (motion.matches || document.hidden) {
          stop();
          return;
        }
        if (!image.naturalWidth || canvas.dataset.unavailable) return;
        try {
          painter ||= createCloudPainter(canvas, image, art);
        } catch {
          // A driver or context failure leaves the CSS atmosphere available.
        }
        if (!painter) canvas.dataset.unavailable = 'true';
        else if (frame === undefined) {
          painter.draw(elapsed / 1000);
          canvas.dataset.ready = 'true';
          frame = window.requestAnimationFrame(render);
        }
      }
      function dropContext(event) {
        event.preventDefault();
        stop();
        painter = undefined;
        delete canvas.dataset.ready;
        canvas.dataset.unavailable = 'true';
      }
      function restoreContext() {
        delete canvas.dataset.unavailable;
        refresh();
      }
      image.addEventListener('load', refresh);
      motion.addEventListener('change', refresh);
      document.addEventListener('visibilitychange', refresh);
      canvas.addEventListener('webglcontextlost', dropContext);
      canvas.addEventListener('webglcontextrestored', restoreContext);
      refresh();
      return () => {
        stop();
        painter?.dispose();
        image.removeEventListener('load', refresh);
        motion.removeEventListener('change', refresh);
        document.removeEventListener('visibilitychange', refresh);
        canvas.removeEventListener('webglcontextlost', dropContext);
        canvas.removeEventListener('webglcontextrestored', restoreContext);
      };
    }, [art, imageRef]);
    return h('canvas', { className: 'pr-cover-clouds', ref: canvasRef });
  });
