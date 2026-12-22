// dot-ui Studio — the WebGL2 renderer. One fragment shader does the whole edit, so the preview and the export are the
// same pixels: geometry (crop, straighten, 90° turns, flips), white balance, exposure, tone, clarity, sharpen,
// curves, colour mixer (HSL), vibrance/saturation, a local adjustment through a mask, background replacement through
// a subject mask, vignette and grain. Sharpen/clarity read the source's mip levels (unsharp masks at two scales).
'use strict';

const N_P = 16;            // global sliders, in this order:
const P_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temp', 'tint',
  'vibrance', 'saturation', 'clarity', 'sharpen', 'vignette', 'grain', 'dehaze', 'fade'];
const L_KEYS = ['exposure', 'contrast', 'highlights', 'shadows', 'temp', 'tint', 'saturation', 'clarity'];
const HSL_BANDS = ['red', 'orange', 'yellow', 'green', 'aqua', 'blue', 'purple', 'magenta'];

const VS = `#version 300 es
in vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D uSrc, uLut, uLocalMask, uBgMask, uBgImg;
uniform vec2 uSrcSize, uOutSize, uFrame;
uniform mat3 uM, uBgM;
uniform vec4 uView;                   // offset x, offset y, scale (frame px per output px), flip y (1 = display)
uniform float uLodBase, uClarLod;
uniform float uP[${N_P}];
uniform float uHsl[24];
uniform float uL[8];
uniform int uLocalOn, uBgMode, uBefore, uShowMask;
uniform vec3 uBgColor, uFill;
out vec4 o;

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 toLin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
vec3 hsv2rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}

// light + colour on an sRGB value; detail = local contrast signal (sRGB luma minus its blur)
vec3 grade(vec3 s, float detail, float ex, float ct, float hi, float sh, float wh, float bl, float te, float ti,
           float vib, float sat, float cla, float dh) {
  vec3 c = toLin(s);
  c *= vec3(1.0 + te * 0.32 + ti * 0.08, 1.0 - ti * 0.24, 1.0 - te * 0.32 + ti * 0.08);
  c *= exp2(ex * 4.0);
  vec3 p = toSrgb(c);
  float bp = -bl * 0.12, wp = 1.0 - wh * 0.25;
  p = (p - bp) / max(wp - bp, 0.05);
  float L = luma(p);
  float sm = 1.0 - smoothstep(0.0, 0.6, L); sm *= sm;
  float hm = smoothstep(0.4, 1.05, L);
  float nL = L + sh * 0.55 * sm * (sh > 0.0 ? (1.0 - L) : L);
  nL += hi * 0.55 * hm * (hi > 0.0 ? (1.0 - nL) * 0.8 + 0.04 : nL * 0.75);
  // brighten/darken through luminance: half multiplicative (keeps the hue), half additive (no saturation blow-up
  // in deep shadows, where a big ratio would turn brown bark orange)
  float ratio = L > 0.002 ? min(nL / L, 2.5) : 1.0;
  p = mix(p * ratio, p + (nL - L), 0.6);
  float mid = clamp(1.0 - abs(nL - 0.5) * 1.5, 0.0, 1.0);
  p += detail * cla * 1.6 * mid;
  if (dh != 0.0) { p = (p - dh * 0.09) / (1.0 - dh * 0.09); }
  vec3 q = clamp(p, 0.0, 1.0);
  if (ct > 0.0) p = mix(p, q * q * (3.0 - 2.0 * q) + (p - q), ct);
  else p = mix(p, 0.5 + (p - 0.5) * 0.45, -ct);
  L = luma(p);
  float mx = max(p.r, max(p.g, p.b)), mn = min(p.r, min(p.g, p.b));
  float cs = (mx - mn) / (mx + 1e-4);
  float k = (1.0 + sat) * (1.0 + dh * 0.25);
  k *= vib > 0.0 ? 1.0 + vib * (1.0 - cs) * 1.3 : 1.0 + vib * 0.8;
  return L + (p - L) * max(k, 0.0);
}

vec3 sampleAt(vec2 uv, float lod) { return textureLod(uSrc, uv, lod).rgb; }

vec3 full(vec2 uv, vec2 uvOut, float lodAdd) {
  float lod = uLodBase + lodAdd;
  vec3 base = sampleAt(uv, lod);
  if (uP[11] > 0.0) { vec3 b = sampleAt(uv, lod + 1.25); base += (base - b) * uP[11] * 2.4; }
  float detail = 0.0;
  if (uP[10] != 0.0 || uL[7] != 0.0) detail = luma(base) - luma(sampleAt(uv, max(uClarLod, lod + 1.5)));
  vec3 p = grade(base, detail, uP[0], uP[1], uP[2], uP[3], uP[4], uP[5], uP[6], uP[7], uP[8], uP[9], uP[10], uP[14]);
  // curves: per channel then the RGB master
  vec3 q = clamp(p, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0;
  p = vec3(texture(uLut, vec2(q.r, 0.5)).r, texture(uLut, vec2(q.g, 0.5)).g, texture(uLut, vec2(q.b, 0.5)).b);
  q = p * (255.0 / 256.0) + 0.5 / 256.0;
  p = vec3(texture(uLut, vec2(q.r, 0.5)).a, texture(uLut, vec2(q.g, 0.5)).a, texture(uLut, vec2(q.b, 0.5)).a);
  // colour mixer
  vec3 hsv = rgb2hsv(clamp(p, 0.0, 1.0));
  float dh = 0.0, ds = 0.0, dl = 0.0, wsum = 0.0;
  float C[8] = float[8](0.0, 0.0833, 0.1667, 0.3333, 0.5, 0.625, 0.75, 0.875);
  for (int i = 0; i < 8; i++) {
    float d = abs(hsv.x - C[i]); d = min(d, 1.0 - d);
    float w = clamp(1.0 - d / 0.1, 0.0, 1.0);
    dh += uHsl[i * 3] * w; ds += uHsl[i * 3 + 1] * w; dl += uHsl[i * 3 + 2] * w; wsum += w;
  }
  if (wsum > 0.0) {
    hsv.x = fract(hsv.x + dh * 0.085);
    hsv.y = clamp(hsv.y * (1.0 + ds), 0.0, 1.0);
    hsv.z = clamp(hsv.z * (1.0 + dl * 0.55 * smoothstep(0.05, 0.4, hsv.y)), 0.0, 1.0);
    p = hsv2rgb(hsv);
  }
  // a local adjustment through a mask (select subject / sky / painted area)
  if (uLocalOn == 1) {
    float m = texture(uLocalMask, uv).r;
    if (m > 0.002) {
      float dl2 = uL[7] != 0.0 ? luma(base) - luma(sampleAt(uv, max(uClarLod, lod + 1.5))) : 0.0;
      vec3 l = grade(clamp(p, 0.0, 1.0), dl2, uL[0], uL[1], uL[2], uL[3], 0.0, 0.0, uL[4], uL[5], 0.0, uL[6], uL[7], 0.0);
      p = mix(p, l, m);
      if (uShowMask == 1) p = mix(p, vec3(0.84, 0.10, 0.13), m * 0.45);
    }
  }
  // fade (matte), vignette, grain
  if (uP[15] != 0.0) p = p * (1.0 - uP[15] * 0.16) + uP[15] * 0.09;
  if (uP[12] != 0.0) {
    vec2 d = (uvOut - 0.5) * vec2(uOutSize.x / max(uOutSize.x, uOutSize.y), uOutSize.y / max(uOutSize.x, uOutSize.y)) * 2.0;
    float v = smoothstep(0.35, 1.25, length(d));
    p *= 1.0 + uP[12] * v * 0.95;
  }
  if (uP[13] > 0.0) {
    float g = hash(floor(uvOut * uOutSize / 1.6)) - 0.5;
    p += g * uP[13] * 0.16 * (0.4 + 0.6 * (1.0 - abs(luma(p) - 0.5) * 2.0));
  }
  return p;
}

void main() {
  vec2 fc = vec2(gl_FragCoord.x, uView.w > 0.5 ? uFrame.y - gl_FragCoord.y : gl_FragCoord.y);
  vec2 op = (fc - uView.xy) / uView.z;
  if (op.x < 0.0 || op.y < 0.0 || op.x > uOutSize.x || op.y > uOutSize.y) { o = vec4(uFill, 0.0); return; }
  vec2 uvOut = op / uOutSize;
  vec2 uv = (uM * vec3(uvOut, 1.0)).xy;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) { o = vec4(0.07, 0.07, 0.07, 1.0); return; }
  if (uBefore == 1) { o = vec4(sampleAt(uv, uLodBase), 1.0); return; }
  vec3 p = full(uv, uvOut, 0.0);
  float alpha = 1.0;
  if (uBgMode > 0) {
    float a = smoothstep(0.08, 0.92, texture(uBgMask, uv).r);
    vec3 bg;
    if (uBgMode == 1) bg = uBgColor;
    else if (uBgMode == 2) bg = full(uv, uvOut, 4.2 + (uOutSize.x > 2000.0 ? 1.0 : 0.0));
    else if (uBgMode == 4) bg = texture(uBgImg, (uBgM * vec3(uvOut, 1.0)).xy).rgb;
    else bg = p;
    if (uBgMode == 3) alpha = a; else p = mix(bg, p, a);
  }
  o = vec4(clamp(p, 0.0, 1.0), alpha);
}`;

class Renderer {
  constructor(canvas) {
    this.c = canvas;
    const gl = this.gl = canvas.getContext('webgl2', {preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: false});
    if (!gl) throw new Error('WebGL2 is not available');
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const sh = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); return x; };
    const p = this.prog = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(p, 'aPos'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = {};
    for (const n of ['uSrc', 'uLut', 'uLocalMask', 'uBgMask', 'uBgImg', 'uSrcSize', 'uOutSize', 'uFrame', 'uM', 'uBgM', 'uView',
      'uLodBase', 'uClarLod', 'uP', 'uHsl', 'uL', 'uLocalOn', 'uBgMode', 'uBefore', 'uShowMask', 'uBgColor', 'uFill'])
      this.u[n] = gl.getUniformLocation(p, n);
    [['uSrc', 0], ['uLut', 1], ['uLocalMask', 2], ['uBgMask', 3], ['uBgImg', 4]].forEach(([n, i]) => gl.uniform1i(this.u[n], i));
    this.lut = this._tex(1); this.setLut(null);
    this.blank = this._tex(2, 1, 1, new Uint8Array([0, 0, 0, 255]));
    this.cache = new Map();          // url -> {tex, w, h}
    this.src = null;
  }

  _tex(unit, w, h, data, mip) {
    const gl = this.gl, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (data) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return t;
  }

  /** load a picture (url) as a texture; resolves {tex, w, h}. Bigger than the GPU allows: scaled down. */
  load(url, mip = true) {
    if (this.cache.has(url)) return Promise.resolve(this.cache.get(url));
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => {
        const gl = this.gl;
        let src = im, w = im.naturalWidth, h = im.naturalHeight;
        if (Math.max(w, h) > this.maxTex) {
          const k = this.maxTex / Math.max(w, h); const cv = document.createElement('canvas');
          cv.width = Math.round(w * k); cv.height = Math.round(h * k); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
          src = cv; w = cv.width; h = cv.height;
        }
        const t = this._tex(5, 0, 0, null, mip);
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        if (mip) gl.generateMipmap(gl.TEXTURE_2D);
        const e = {tex: t, w, h, img: im};
        this.cache.set(url, e);
        res(e);
      };
      im.onerror = () => rej(new Error('could not read the picture'));
      im.src = url;
    });
  }

  forget(keep) {
    for (const [url, e] of this.cache) if (!keep.has(url)) { this.gl.deleteTexture(e.tex); this.cache.delete(url); }
  }

  /** 256×1 RGBA: R,G,B channel curves and the master in A */
  setLut(bytes) {
    const gl = this.gl;
    if (!bytes) { bytes = new Uint8Array(1024); for (let i = 0; i < 256; i++) bytes.fill(i, i * 4, i * 4 + 4); }
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.lut);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
  }

  /** output uv -> source uv, for an edit's geometry (all in the upright source's pixels) */
  static matrix(g, W, H) {
    const odd = g.rot % 2 === 1, Wo = odd ? H : W, Ho = odd ? W : H;
    const mul = (a, b) => [0, 1, 2].map(r => [0, 1, 2].map(c => a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c]));
    const cr = g.crop || {x: 0, y: 0, w: Wo, h: Ho};
    const A = [[cr.w, 0, cr.x], [0, cr.h, cr.y], [0, 0, 1]];
    const t = (g.angle || 0) * Math.PI / 180, cs = Math.cos(t), sn = Math.sin(t), cx = Wo / 2, cy = Ho / 2;
    const B = [[cs, -sn, cx - cs * cx + sn * cy], [sn, cs, cy - sn * cx - cs * cy], [0, 0, 1]];
    const C = [[1 / Wo, 0, 0], [0, 1 / Ho, 0], [0, 0, 1]];
    const D = [[g.flipH ? -1 : 1, 0, g.flipH ? 1 : 0], [0, g.flipV ? -1 : 1, g.flipV ? 1 : 0], [0, 0, 1]];
    const E = [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 1, 0], [-1, 0, 1], [0, 0, 1]],
      [[-1, 0, 1], [0, -1, 1], [0, 0, 1]], [[0, -1, 1], [1, 0, 0], [0, 0, 1]]][((g.rot % 4) + 4) % 4];
    const M = mul(E, mul(D, mul(C, mul(B, A))));
    return {m: new Float32Array([M[0][0], M[1][0], 0, M[0][1], M[1][1], 0, M[0][2], M[1][2], 1]), Wo, Ho, out: [cr.w, cr.h]};
  }

  /**
   * draw: st = edit state, src = {tex,w,h}, masks = {local, bg, bgImg} textures,
   * view = {frame:[w,h], off:[x,y], scale, display:true}, opts = {before, showMask, full (ignore crop)}
   */
  draw(st, src, masks, view, opts = {}) {
    const gl = this.gl, u = this.u;
    const geo = opts.full ? {...st.geo, crop: null} : st.geo;
    const g = Renderer.matrix(geo, src.w, src.h);
    gl.uniformMatrix3fv(u.uM, false, g.m);
    gl.uniform2f(u.uSrcSize, src.w, src.h);
    gl.uniform2f(u.uOutSize, g.out[0], g.out[1]);
    gl.uniform2f(u.uFrame, view.frame[0], view.frame[1]);
    gl.uniform4f(u.uView, view.off[0], view.off[1], view.scale, view.display ? 1 : 0);
    const srcPerPx = 1 / view.scale;
    gl.uniform1f(u.uLodBase, Math.max(0, Math.log2(Math.max(srcPerPx, 1e-6))));
    gl.uniform1f(u.uClarLod, Math.max(1, Math.log2(Math.max(src.w, src.h) / 160)));
    gl.uniform1fv(u.uP, P_KEYS.map(k => (st.p[k] || 0) / 100));
    gl.uniform1fv(u.uHsl, HSL_BANDS.flatMap(b => (st.hsl[b] || [0, 0, 0]).map(v => v / 100)));
    const lo = st.local || {};
    gl.uniform1fv(u.uL, L_KEYS.map(k => ((lo.p || {})[k] || 0) / 100));
    gl.uniform1i(u.uLocalOn, masks.local ? 1 : 0);
    gl.uniform1i(u.uShowMask, opts.showMask ? 1 : 0);
    const bg = st.bg || {};
    const mode = masks.bg ? ({color: 1, blur: 2, transparent: 3, image: 4}[bg.mode] || 0) : 0;
    gl.uniform1i(u.uBgMode, mode === 4 && !masks.bgImg ? 0 : mode);
    const col = (bg.color || '#ffffff').match(/\w\w/g).map(x => parseInt(x, 16) / 255);
    gl.uniform3f(u.uBgColor, col[0], col[1], col[2]);
    if (masks.bgImg) {                               // cover-fit the new background over the output
      const ar = g.out[0] / g.out[1], br = masks.bgImg.w / masks.bgImg.h;
      const sx = ar > br ? 1 : ar / br, sy = ar > br ? br / ar : 1;
      gl.uniformMatrix3fv(u.uBgM, false, new Float32Array([sx, 0, 0, 0, sy, 0, (1 - sx) / 2, (1 - sy) / 2, 1]));
    }
    gl.uniform1i(u.uBefore, opts.before ? 1 : 0);
    const f = opts.fill || [0.043, 0.043, 0.043];
    gl.uniform3f(u.uFill, f[0], f[1], f[2]);
    const bind = (unit, t) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t || this.blank); };
    bind(0, src.tex); bind(2, masks.local?.tex); bind(3, masks.bg?.tex); bind(4, masks.bgImg?.tex);
    gl.viewport(0, 0, view.frame[0], view.frame[1]);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return g;
  }

  /** the edited picture at w×h, as RGBA rows top-down (tiles, so it can be bigger than the canvas) */
  pixels(st, src, masks, w, h, opts = {}) {
    const gl = this.gl;
    const T = Math.min(4096, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
    const fb = gl.createFramebuffer(), rb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, T, T);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, rb);
    const g0 = Renderer.matrix(opts.full ? {...st.geo, crop: null} : st.geo, src.w, src.h);
    const scale = w / g0.out[0];
    const out = new Uint8ClampedArray(w * h * 4), tile = new Uint8Array(T * T * 4);
    for (let ty = 0; ty < h; ty += T) for (let tx = 0; tx < w; tx += T) {
      const tw = Math.min(T, w - tx), th = Math.min(T, h - ty);
      this.draw(st, src, masks, {frame: [T, T], off: [-tx, -ty], scale, display: false}, {...opts, fill: [0, 0, 0]});
      gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, tile);
      for (let y = 0; y < th; y++) out.set(tile.subarray(y * tw * 4, (y + 1) * tw * 4), ((ty + y) * w + tx) * 4);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb); gl.deleteRenderbuffer(rb);
    return out;
  }
}
