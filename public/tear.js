// 화면 찢기. 화면 그림을 두 조각의 종이로 만들어 말고 떨어뜨린다. (Three.js: public/vendor/three)
// 지원서를 삭제할 때만 쓰므로 삭제할지 묻는 동안 처음 불러온다.
import { snapshot, warm } from './snapshot.js';
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };


let G = null; // 3D 장면. 한 번 찢으면 버린다
let S = null; // 이번에 찢는 자리와 부스러기

/* ---------- 셰이더 ---------- */
// 종이 좌표: 가운데가 (0,0), 위가 +y, 단위는 화면 px. 옆면(side)은 왼쪽 조각 -1, 오른쪽 조각 +1.
const COMMON = `
uniform vec2 uSize; uniform float uX0, uTip, uSeed, uSide, uPsi, uTheta, uR; uniform mat4 uPiece;
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
// 찢어지는 길. 큰 흐름은 JS의 pathX와 같은 식이어야 한다.
float path(float y){ return uX0 + 17.*sin(y*.0081+uSeed) + 9.*sin(y*.021+uSeed*2.3) + 4.*sin(y*.057+uSeed*4.1); }
`;
const BEND = `
vec3 bend(vec2 q){
  vec2 tip=vec2(path(uTip),uTip);
  vec2 u=vec2(uSide*sin(uPsi),cos(uPsi)), n=vec2(-uSide*cos(uPsi),sin(uPsi));
  vec2 r=q-tip; float a=dot(r,u), d=dot(r,n);
  vec3 p=vec3(q,0.);
  if(d>0.){
    float R=uR*(.45+.55*smoothstep(-.1,.75,a/uSize.y));
    float ph=min(d/R,uTheta), s=d-R*ph;
    p.xy=tip+u*a+n*(R*sin(ph)+s*cos(ph));
    p.z=R*(1.-cos(ph))+s*sin(ph);
  }
  p.z+=uSide*.25+.25;
  return (uPiece*vec4(p,1.)).xyz;
}`;
const EDGE = `
// 조각의 가장자리까지 거리(안쪽이 +). ink는 인쇄면이 끝나는 곳까지 거리.
void edge(vec2 q,out float cut,out float ink){
  float w=path(q.y)+ (noise(q*vec2(.16,.22)+uSeed)-.5)*7. + (noise(q*vec2(.5,.8))-.5)*3.;
  float torn=smoothstep(0.,26.,q.y-uTip);
  float band=3.+15.*smoothstep(.3,.85,noise(vec2(q.y*.017,uSeed*7.)))+(noise(q*vec2(.3,.45)+9.)-.5)*5.;
  float hair=(noise(q*vec2(.9,1.7)+3.)-.5)*2.6;
  if(uSide<0.){ cut=w+(band+hair)*torn+1.-q.x; ink=w-q.x; }
  else { cut=q.x-w-hair*torn; ink=q.x-w-(1.5+band*.22)*torn; }
  ink+=4.*(1.-torn); if(torn<=0.) ink=9.;
}`;
const paperVS = `${COMMON}${BEND}
uniform mat4 uLight; varying vec2 vQ; varying vec3 vN,vL;
void main(){
  vec2 q=position.xy; vQ=q;
  vec3 p=bend(q); float e=1.5;
  vN=cross(bend(q+vec2(e,0))-bend(q-vec2(e,0)),bend(q+vec2(0,e))-bend(q-vec2(0,e)));
  vL=(uLight*vec4(p,1.)).xyz*.5+.5;
  gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
}`;
const SHADOW = `
uniform highp sampler2DShadow uShadow; uniform sampler2D uBlock; uniform vec2 uTexel; uniform float uRange;
float ign(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
// 가린 물체가 멀수록 넓게 퍼지는 부드러운 그림자
float shadow(vec3 l,float bias,float wide){
  float a=ign(gl_FragCoord.xy)*6.2832, sum=0., cnt=0., z=l.z-bias/uRange;
  for(int i=0;i<8;i++){ float f=(float(i)+.5)/8.,t=a+float(i)*2.39996;
    float d=texture2D(uBlock,l.xy+vec2(cos(t),sin(t))*sqrt(f)*wide*uTexel).r;
    if(d<z){sum+=z-d;cnt+=1.;} }
  if(cnt<.5) return 0.;
  float rad=clamp(sum/cnt*uRange*.22,2.5,wide), occ=0.;
  for(int i=0;i<14;i++){ float f=(float(i)+.5)/14.,t=a+float(i)*2.39996;
    occ+=1.-texture(uShadow,vec3(l.xy+vec2(cos(t),sin(t))*sqrt(f)*rad*uTexel,z)); }
  return occ/14.;
}`;
const paperFS = `${COMMON}${EDGE}${SHADOW}
uniform sampler2D uMap; uniform vec3 uSun; uniform vec3 uBack; varying vec2 vQ; varying vec3 vN,vL;
void main(){
  float cut,ink; edge(vQ,cut,ink);
  float aa=fwidth(vQ.x)*.5+fwidth(vQ.y)*.25; aa=min(aa,1.2);
  float alpha=smoothstep(-aa,aa,cut); if(alpha<.04) discard;
  vec2 uv=vQ/uSize+.5;
  float fibre=noise(vQ*vec2(.35,1.3))*.5+noise(vQ*vec2(1.6,.5)+7.)*.5;
  vec3 white=vec3(.985,.975,.95)*(.87+.17*fibre);
  vec3 N=normalize(vN), col;
  if(gl_FrontFacing){ col=texture2D(uMap,uv).rgb; col=mix(white,col,smoothstep(-.8,.8,ink)); }
  else { N=-N; col=uBack*(.975+.04*fibre); col=mix(col,col*texture2D(uMap,uv).rgb,.07);
         col=mix(white*1.02,col,smoothstep(0.,7.,cut)); }
  float lit=1.+.62*(max(dot(N,uSun),-.25)-uSun.z);
  lit-=.27*shadow(vL,8.,20.);
  gl_FragColor=vec4(col*lit,1.)*alpha;
}`;
const depthFS = `${COMMON}${EDGE} varying vec2 vQ;
void main(){ float c,i; edge(vQ,c,i); if(c<0.) discard; gl_FragColor=vec4(gl_FragCoord.z); }`;
const floorVS = `uniform mat4 uLight; varying vec3 vL;
void main(){ vL=(uLight*vec4(position,1.)).xyz*.5+.5; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }`;
const floorFS = `${SHADOW} uniform float uDim,uK; varying vec3 vL;
void main(){ float s=shadow(vL,1.,34.); gl_FragColor=vec4(0.03,0.025,0.05,1.)*(1.-(1.-s*uK)*(1.-uDim)); }`;

/* ---------- 3D 장면 ---------- */
function build(T) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  // 떠오르는 안내(z-index 80 이상)와 토스트는 가리지 않는다.
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:60;pointer-events:none';
  T.ColorManagement.enabled = false;
  const r = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: true });
  r.outputColorSpace = T.LinearSRGBColorSpace;
  r.autoClear = false;
  const cam = new T.PerspectiveCamera(), sun = new T.OrthographicCamera();
  const depth = new T.WebGLRenderTarget(1024, 1024, { depthTexture: new T.DepthTexture(1024, 1024, T.UnsignedIntType), type: T.HalfFloatType });
  Object.assign(depth.depthTexture, { compareFunction: T.LessEqualCompare, minFilter: T.LinearFilter, magFilter: T.LinearFilter });
  const u = { uSize: { value: new T.Vector2() }, uX0: { value: 0 }, uTip: { value: 0 }, uSeed: { value: 1 }, uLight: { value: new T.Matrix4() },
    uShadow: { value: depth.depthTexture }, uBlock: { value: depth.texture }, uTexel: { value: new T.Vector2() }, uRange: { value: 1 }, uMap: { value: null }, uSun: { value: new T.Vector3(-.42, .5, .76).normalize() },
    uBack: { value: new T.Color(0.955, 0.94, 0.905) }, uDim: { value: 0 }, uK: { value: .5 } };
  const scene = new T.Scene(), shade = new T.Scene();
  const blend = { transparent: true, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor };
  const floor = new T.Mesh(new T.PlaneGeometry(1, 1), new T.ShaderMaterial({ vertexShader: floorVS, fragmentShader: floorFS, uniforms: u, depthWrite: false, depthTest: false, ...blend }));
  floor.renderOrder = 0; floor.frustumCulled = false; scene.add(floor);
  const pieces = [-1, 1].map((side) => {
    const own = { ...u, uSide: { value: side }, uPsi: { value: .4 }, uTheta: { value: 0 }, uR: { value: 90 }, uPiece: { value: new T.Matrix4() } };
    const m = new T.Mesh(new T.BufferGeometry(), new T.ShaderMaterial({ vertexShader: paperVS, fragmentShader: paperFS, uniforms: own, side: T.DoubleSide, forceSinglePass: true, ...blend }));
    const d = new T.Mesh(m.geometry, new T.ShaderMaterial({ vertexShader: paperVS, fragmentShader: depthFS, uniforms: own, side: T.DoubleSide }));
    m.frustumCulled = d.frustumCulled = false; m.renderOrder = side < 0 ? 1 : 2;
    scene.add(m); shade.add(d);
    return { m, d, own, side };
  });
  // 찢을 때 튀는 종이 부스러기
  const bitGeo = new T.BufferGeometry();
  bitGeo.setAttribute('position', new T.Float32BufferAttribute([-1, -.5, 0, .7, -.8, 0, 1, .5, 0, -.5, .8, 0], 3));
  bitGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const bits = new T.InstancedMesh(bitGeo, new T.MeshBasicMaterial({ side: T.DoubleSide, transparent: true }), 34);
  bits.renderOrder = 3; bits.frustumCulled = false; scene.add(bits);
  for (let i = 0; i < 34; i++) bits.setColorAt(i, new T.Color().setScalar(.86 + .13 * Math.random()));

  return { T, r, canvas, cam, sun, depth, u, scene, shade, floor, pieces, bits, w: 0, h: 0 };
}

function fit(ratio) {
  const { T, r, cam, sun, u } = G, w = innerWidth, h = innerHeight;
  Object.assign(G, { w, h });
  r.setPixelRatio(ratio); r.setSize(w, h, false);
  const D = 1.45 * Math.max(w, h, 700);
  cam.fov = 2 * Math.atan(h / 2 / D) * 180 / Math.PI; cam.aspect = w / h; cam.near = D * .12; cam.far = D * 1.3;
  cam.position.set(0, 0, D); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  // 해: 왼쪽 위 앞. 화면 둘레까지 넉넉히 담는다
  const ex = w * .5 + 260, ey = h * .5 + 260;
  Object.assign(sun, { left: -ex, right: ex, top: ey, bottom: -ey, near: 1, far: 2400 });
  sun.position.copy(u.uSun.value).multiplyScalar(1400); sun.lookAt(0, 0, 0);
  sun.updateProjectionMatrix(); sun.updateMatrixWorld();
  u.uLight.value.multiplyMatrices(sun.projectionMatrix, sun.matrixWorldInverse);
  u.uTexel.value.set(.5 / ex, .5 / ey); u.uRange.value = sun.far - sun.near;
  u.uSize.value.set(w, h);
  G.floor.geometry.dispose(); G.floor.geometry = new T.PlaneGeometry(w * 1.1, h * 1.1).translate(0, 0, -10);
}

const pathX = (y, x0, s) => x0 + 17 * Math.sin(y * .0081 + s) + 9 * Math.sin(y * .021 + s * 2.3) + 4 * Math.sin(y * .057 + s * 4.1);

// 조각마다 필요한 폭만 촘촘한 그물로 만든다
function mesh(x0) {
  const { T, w, h, pieces } = G, step = Math.max(9, Math.sqrt(w * h) / 110);
  for (const { m, d, side } of pieces) {
    const a = side < 0 ? -w / 2 : Math.max(-w / 2, x0 - 44), b = side < 0 ? Math.min(w / 2, x0 + 66) : w / 2;
    const g = new T.PlaneGeometry(b - a, h, Math.ceil((b - a) / step), Math.ceil(h / step)).translate((a + b) / 2, 0, 0);
    m.geometry.dispose(); m.geometry = d.geometry = g;
  }
}

/* ---------- 한 장면: p는 찢긴 정도(0~1), f는 떨어지는 정도(0~1) ---------- */
function pose(p, f, now) {
  const { T, r, cam, sun, depth, u, scene, shade, pieces, w, h } = G;
  const tip = h / 2 + 6 - p * (h * 1.03 + 12);
  u.uTip.value = tip;
  // 살짝만 찢은 예고에서도 끝이 말려 벌어진 것이 보이게 한다.
  const open = Math.max(smooth(p * 2.6), .42 * smooth(p * 14) * (1 - smooth(p * 4))), narrow = Math.atan(w * .5 / h);
  for (const { own, side } of pieces) {
    const k = side < 0 ? 1 : .9;
    own.uPsi.value = clamp(narrow * .85 + .2 * k + .1 * p, .3, .85);
    own.uTheta.value = mix(.25, 2.25 * k + .25, open) - .7 * smooth(f * 1.3) + (S.wob || 0) * side * .1;
    own.uR.value = clamp(Math.min(w, h) * .23, 70, 150) * (1 + .35 * f) / k;
    // 다 찢긴 뒤에는 무게를 따라 양쪽으로 떨어진다. 오른쪽이 조금 늦게 떨어진다
    const t = clamp(side < 0 ? f * 1.12 : f * 1.12 - .12), fall = t * t;
    const c = new T.Vector3(side * w * .25, -h * .2, 0), M = own.uPiece.value, q = new T.Matrix4();
    M.makeTranslation(c.x + side * (w * .16 * t + w * .3 * fall), c.y + h * .06 * Math.sin(Math.min(1, t * 3) * Math.PI) * (1 - t) - h * 1.75 * fall * (.45 + .55 * t), 60 * Math.sin(t * Math.PI));
    M.multiply(q.makeRotationZ(-side * (.05 * smooth(t * 4) + .55 * fall)));
    M.multiply(q.makeRotationY(side * .5 * Math.sin(t * 5.2) * t));
    M.multiply(q.makeRotationX(-.55 * t * k));
    M.multiply(q.makeTranslation(-c.x, -c.y, 0));
  }
  u.uDim.value = .16 * (1 - smooth(p * .7 + f * .6));
  u.uK.value = .5 * (1 - smooth((f - .55) / .45) * .6);
  bitsAt(p, now);
  r.setRenderTarget(depth); r.setClearColor(0xffffff, 1); r.clear(); r.render(shade, sun);
  r.setRenderTarget(null); r.setClearColor(0, 0); r.clear(); r.render(scene, cam);
}

function bitsAt(p, now) {
  const { T, bits, h } = G, o = G.o ||= new T.Object3D();
  S.bits.forEach((b, i) => {
    if (S.back) b.t = 0;
    else if (!b.t && p > b.p) b.t = now;
    const a = b.t ? (now - b.t) / 1000 : 0;
    o.scale.setScalar(b.t && a < 2.2 ? b.s : 0);
    const y = h / 2 - b.p * h;
    o.position.set(pathX(y, S.x0, S.seed) + b.vx * a, y + b.vy * a - 620 * a * a, 20 + b.vz * a);
    o.rotation.set(a * b.r, a * b.r * .7, b.r);
    o.updateMatrix(); bits.setMatrixAt(i, o.matrix);
  });
  bits.instanceMatrix.needsUpdate = true;
}

/* ---------- 재생 ---------- */
const TEAR = 950, FALL = 900, LAP = 90; // ms
// 종이는 고르게 찢어지지 않는다: 버티다가 쭉, 걸렸다가 다시 쭉
const rip = (t) => { const k = [[0, 0], [.1, .025], [.36, .36], [.47, .42], [.74, .8], [.81, .84], [1, 1]];
  for (let i = 1; i < k.length; i++) if (t <= k[i][0]) { const [a, b] = [k[i - 1], k[i]]; return mix(a[1], b[1], smooth((t - a[0]) / (b[0] - a[0]))); } return 1; };

const ratio = () => Math.min(devicePixelRatio || 1, 2);

// 묻는 동안 미리 불러 두어 확인하면 바로 찢는다.
let preparing = null;
export function prepare() {
  return preparing ??= (async () => {
    const [T] = await Promise.all([import('./vendor/three/three.module.min.js'), warm()]);
    G = build(T);
    await G.r.compileAsync(G.scene, G.cam);
  })().catch(e => { dispose(); throw e; });
}

export function dispose() {
  preparing = null;
  if (!G) return;
  const { r, canvas, u, depth, pieces, floor, bits } = G;
  G = S = null;
  canvas.remove();
  u.uMap.value?.dispose();
  depth.dispose();
  for (const o of [floor, bits, ...pieces.flatMap(p => [p.m, p.d])]) { o.geometry.dispose(); o.material.dispose(); }
  r.dispose();
  r.forceContextLoss();
}

// 화면을 찍어 두고, 찢을 준비가 된 종이를 돌려준다. 장면은 하나뿐이라 마지막에 찍은 종이만 쓸 수 있다.
let owner = null;
export async function capture() {
  const w = innerWidth, h = innerHeight, theme = document.documentElement.dataset.theme;
  const paper = {};
  owner = paper;
  const [picture] = await Promise.all([snapshot(document.getElementById('app'), ratio()), prepare()]);
  let laid = false;
  const ready = () => { if (!laid) lay(picture); laid = true; };
  const mine = () => owner === paper && !!G;
  return Object.assign(paper, {
    // 찍은 뒤 창 크기나 테마가 바뀌면 화면이 어긋나므로 쓰지 않는다.
    fits: () => mine() && w === innerWidth && h === innerHeight && theme === document.documentElement.dataset.theme,
    peek(on) { if (laid || on) { ready(); return peek(on); } },
    play(update, signal) { ready(); return play(update, signal); },
    join(update, signal) { ready(); return join(update, signal); },
    // 살짝 찢긴 종이는 도로 붙인 뒤 치운다.
    async close(now) {
      if (!mine()) return;
      try { if (!now && laid && S.p > 0 && G.canvas.isConnected) await peek(false); }
      finally { if (mine()) dispose(); }
    },
  });
}

function lay(picture) {
  const { T, u, r } = G;
  u.uMap.value?.dispose();
  fit(ratio());
  const { w } = G;
  const tex = new T.CanvasTexture(picture);
  tex.anisotropy = 4;
  tex.minFilter = T.LinearMipmapLinearFilter;
  u.uMap.value = tex;
  S = {
    x0: w * (Math.random() * .16 - .08), seed: 1 + Math.random() * 5, wob: 0, p: 0,
    bits: Array.from({ length: 34 }, () => ({ p: Math.random() * .97, s: 1 + Math.random() ** 2 * 3.4, vx: (Math.random() - .5) * 300, vy: 60 + Math.random() * 230, vz: 60 + Math.random() * 200, r: 3 + Math.random() * 9 })),
  };
  u.uX0.value = S.x0;
  u.uSeed.value = S.seed;
  mesh(S.x0);
  pose(0, 0, 0);
  if (r.getContext().isContextLost()) throw new Error('WebGL을 쓸 수 없습니다');
}

// 설정창 아래, 앱 화면 바로 위에 종이를 놓는다. 벌어진 틈으로 원래 화면이 비치지 않게 바탕색을 깐다.
function cover() {
  const { canvas } = G;
  canvas.style.zIndex = 49;
  canvas.style.background = getComputedStyle(document.body).backgroundColor;
  if (!canvas.isConnected) document.getElementById('app').after(canvas);
}

// 예고: 위쪽만 살짝 찢었다가 치우면 도로 붙인다.
const PEEK = 74; // px
let peeking = 0;
function peek(on) {
  const turn = ++peeking, { h } = G, goal = on ? PEEK / (h * 1.03 + 12) : 0;
  fit(ratio());
  cover();
  let last = 0;
  return new Promise((resolve, reject) => {
    const step = now => {
      if (turn !== peeking || !G) return resolve();
      try {
        if (last) S.p += (goal - S.p) * (1 - Math.exp(-Math.min(now - last, 80) / 75));
        last = now;
        const done = Math.abs(goal - S.p) < .0006;
        if (done) S.p = goal;
        pose(S.p, 0, now);
        if (!done) return requestAnimationFrame(step);
        if (!on) G.canvas.remove();
        resolve();
      } catch (e) { reject(e); }
    };
    requestAnimationFrame(step);
  });
}

async function play(update, signal) {
  peeking++;
  pose(S.p, 0, 0);
  cover();
  // 확인 창과 설정창이 함께 걷히면 그 자리에 찍어 둔 화면이 그대로 있고, 그 아래에서 홈을 그린다.
  const dialogs = [...document.getElementById('modal-root').children];
  await Promise.all(dialogs.map(el => el.animate({ opacity: [1, 0] }, { duration: 140, fill: 'forwards' }).finished));
  await update();
  G.canvas.style.background = '';
  G.canvas.style.zIndex = 60;
  if (!signal.aborted) await run(signal, S.p);
  G?.canvas.remove();
}

// 되돌리기: 떨어진 조각이 거꾸로 올라와 붙으면 그 아래에서 원래 화면을 그린 뒤 종이를 치운다.
async function join(update, signal) {
  S.back = true;
  S.p = 1;
  fit(ratio());
  pose(1, 1, 0);
  G.canvas.style.background = '';
  G.canvas.style.zIndex = 60;
  document.getElementById('app').after(G.canvas);
  await run(signal, 0);
  await update();
  if (!signal.aborted) await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  G?.canvas.remove();
}

function run(signal, from) {
  const total = TEAR + FALL - LAP;
  let t = 0, last = 0, frames = 0, spent = 0, slow = 0;
  return new Promise((resolve, reject) => {
    signal.addEventListener('abort', resolve, { once: true });
    const step = now => {
      if (signal.aborted) return;
      try {
        if (last) {
          t = Math.min(total, t + Math.min(now - last, 80));
          // 기기가 버거워하면 움직이는 동안만 해상도를 낮추고, 그래도 끊길 정도면 바로 다음 화면을 보여준다.
          // 첫 장면을 준비하느라 한두 번 멈칫하는 것은 세지 않는다.
          const took = now - last;
          if (took > 150 && ++slow >= 5) return resolve();
          if (++frames > 2 && frames <= 10) spent += took;
          if (frames === 10 && spent / 8 > 30) fit(ratio() * .6);
        }
        last = now;
        const at = S.back ? total - t : t;
        S.wob = Math.sin(at * .02) * Math.exp(-Math.abs(at - TEAR) / 260);
        S.p = from + (1 - from) * rip(clamp(at / TEAR));
        // 다 붙은 마지막 장면은 원래 화면으로 바꿔도 티가 나지 않게 또렷하게 그린다.
        if (S.back && t === total) fit(ratio());
        pose(S.p, clamp((at - TEAR + LAP) / FALL), now);
      } catch (e) { return reject(e); }
      if (t < total) requestAnimationFrame(step);
      else resolve();
    };
    requestAnimationFrame(step);
  });
}
