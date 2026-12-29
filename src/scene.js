/* ============================================================
   KLUBNIKA FOREST — объёмный ночной лес для Millennium (Steam)
   WebGL-сцена: идёшь по тропе через low-poly лес, по обе стороны
   висят карточки игр из библиотеки. Клик — запуск игры.
   TAB — выйти в обычный Steam, ~ — вернуться в лес.
   ============================================================ */
(function () {
  'use strict';

  if (window.__KLUB_FOREST__) return;
  window.__KLUB_FOREST__ = true;

  var THREE = window.THREE;
  var GAMES = __GAMES__; /* [[appid, name, dataUri], ...] */
  var TREES = __TREES__; /* модели елей (OpenGameArt, CC0): A = LowPolyTree, B = pinetree */
  var BEAR = __BEAR__;   /* модель медведя (OpenGameArt, CC BY 4.0) */

  if (!THREE) {
    console.error('[KlubnikaForest] three.js не загружен');
    return;
  }

  var L = 160;             /* длина петли мира, м */
  var WALK = 2.05;         /* скорость шага, м/с */
  var EYE = 1.62;          /* высота глаз */
  var CARD_W = 1.12;
  var CARD_H = 1.68;
  var TAU = Math.PI * 2;

  /* ---------- утилиты ---------- */
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function smoothstep(a, b, x) {
    var t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function shuffle(arr, seed) {
    var s = seed >>> 0;
    function rnd() {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    }
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* извилистая тропа, периодичная по z с периодом L */
  function pathX(z) {
    var u = (z / L) * TAU;
    return 2.6 * Math.sin(u * 2 + 0.4) + 1.25 * Math.sin(u * 3 + 2.1);
  }
  function pathDX(z) {
    var u = (z / L) * TAU;
    var k = TAU / L;
    return 2.6 * 2 * k * Math.cos(u * 2 + 0.4) + 1.25 * 3 * k * Math.cos(u * 3 + 2.1);
  }
  /* ближайшая копия объекта в мире (бесконечная петля) */
  function wrapZ(z0, camZ) {
    var m = ((camZ - z0) % L + L) % L;
    return camZ - m;
  }

  /* ---------- состояние ---------- */
  var root = null, retEl = null;
  var pickEl = null, pickNameEl = null, metaEl = null;

  var W = 1920, H = 1080;
  var st = {
    mounted: false, hidden: false,
    walked: 0, speed: 1, speedTarget: 1,
    stepPhase: 0,
    hovered: null,
    mx: -1, my: -1, hasMouse: false,
    lookX: 0, lookY: 0,
    turn: 0, turnTarget: 0, pitchLook: 0, pitchTarget: 0,
    lookBack: false, rmb: false, lastMx: 0, lastMy: 0,
    bearChew: 0,
    time: 0, last: 0, raf: 0
  };

  /* three-объекты */
  var renderer = null, scene = null, camera = null;
  var camFill = null, spot = null, beacon = null, sky = null;
  var cards = [], mists = [], particles = null, pBase = [];
  var instanced = [];   /* {mesh, z: Float32Array} */
  var textures = [];
  var bear = null, bearMeal = null, bearMealMat = null, bearEyes = [], bearTeeth = [], bearShadow = null, bearGlow = null;
  var ashMesh = null, deadMesh = null, deadParts = [], _dObj = null;
  var bearLamp = null;

  /* ---------- текстуры-спрайты ---------- */
  function radialTexture(stops) {
    var c = document.createElement('canvas');
    c.width = c.height = 128;
    var g = c.getContext('2d');
    var gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (var i = 0; i < stops.length; i++) gr.addColorStop(stops[i][0], stops[i][1]);
    g.fillStyle = gr;
    g.fillRect(0, 0, 128, 128);
    var t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /* ============================================================
     СБОРКА МИРА
     ============================================================ */
  function buildWorld() {
    var rnd = mulberry32(0xC0FFEE);

    /* ---- рендерер, сцена, камера ---- */
    var canvas = root.querySelector('.kl-gl');
    renderer = new THREE.WebGLRenderer({
      canvas: canvas, antialias: false, alpha: false,
      powerPreference: 'high-performance', stencil: false
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x05090e, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    if ('useLegacyLights' in renderer) renderer.useLegacyLights = true;

    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x0c1a27, 0.047);

    camera = new THREE.PerspectiveCamera(68, W / H, 0.08, 420);
    camera.rotation.order = 'YXZ';
    scene.add(camera);

    /* ---- небо ---- */
    var skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { uT: { value: 0 } },
      vertexShader:
        'varying vec3 vDir; void main(){ vDir = normalize(position);' +
        ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader:
        'precision highp float; varying vec3 vDir; uniform float uT;' +
        'void main(){' +
        '  vec3 d = normalize(vDir);' +
        '  float h = clamp(d.y * 1.15 + 0.08, 0.0, 1.0);' +
        '  vec3 top = vec3(0.005, 0.008, 0.013);' +
        '  vec3 hor = vec3(0.030, 0.054, 0.088);' +
        '  vec3 col = mix(hor, top, pow(h, 0.55));' +
        '  vec3 fw = normalize(vec3(0.0, 0.04, -1.0));' +
        '  float r = max(dot(d, fw), 0.0);' +
        '  col += vec3(0.10, 0.24, 0.48) * pow(r, 9.0) * 0.55;' +
        '  col += vec3(0.42, 0.64, 0.92) * pow(r, 42.0) * 0.34;' +
        '  vec3 bk = normalize(vec3(0.0, 0.05, 1.0));' +
        '  float rb = max(dot(d, bk), 0.0);' +
        '  col += vec3(0.30, 0.035, 0.015) * pow(rb, 6.0);' +
        '  col += vec3(0.72, 0.10, 0.035) * pow(rb, 36.0) * 0.42;' +
        '  gl_FragColor = vec4(col, 1.0);' +
        '}'
    });
    sky = new THREE.Mesh(new THREE.SphereGeometry(300, 24, 14), skyMat);
    scene.add(sky);

    /* ---- свет ---- */
    scene.add(new THREE.HemisphereLight(0x39557a, 0x05070a, 0.34));
    scene.add(new THREE.AmbientLight(0x18242f, 0.20));

    spot = new THREE.SpotLight(0xb9d0ee, 3.5, 60, 0.60, 0.95, 1.0);
    spot.position.set(0, EYE, 0);
    scene.add(spot);
    scene.add(spot.target);

    camFill = new THREE.PointLight(0x5c7ea8, 0.9, 15, 1.2);
    scene.add(camFill);

    /* ---- земля (две копии, период L) ---- */
    var groundGeo = new THREE.PlaneGeometry(96, L, 46, 88);
    groundGeo.rotateX(-Math.PI / 2);
    groundGeo.translate(0, 0, -L / 2); /* z в [-L, 0] */
    var gPos = groundGeo.attributes.position;
    var gCol = new Float32Array(gPos.count * 3);
    var cDirt = new THREE.Color(0x45433a);
    var cDirtDark = new THREE.Color(0x212320);
    var cMoss = new THREE.Color(0x16211f);
    var cMoss2 = new THREE.Color(0x0a1114);
    var tmpC = new THREE.Color();
    for (var i = 0; i < gPos.count; i++) {
      var gx = gPos.getX(i), gz = gPos.getZ(i);
      var d = gx - pathX(gz);
      var ad = Math.abs(d);
      var u = (gz / L) * TAU;
      var edge = smoothstep(1.55, 5.2, ad);
      var hill = edge * (0.95 + 0.55 * Math.sin(u * 5 + gx * 0.13) + 0.32 * Math.sin(gx * 0.27 + u * 8 + 1.2));
      var bump = 0.05 * Math.sin(gx * 1.7 + gz * 0.9) * (1 - edge) + 0.025 * Math.sin(gz * 1.9 + gx * 0.4);
      var rut = Math.exp(-Math.pow((ad - 0.85) / 0.32, 2));
      var gy = hill + bump * (1 - 0.65 * edge) - 0.055 * rut;
      gPos.setY(i, gy);

      var n = 0.5 + 0.5 * Math.sin(u * 4 + gx * 0.45 + 1.7) * Math.sin(u * 9 - gx * 0.22);
      tmpC.copy(cDirt).lerp(cDirtDark, 0.25 + 0.55 * n);
      /* колеи темнее */
      tmpC.lerp(cDirtDark, rut * 0.45);
      tmpC.lerp(cMoss, smoothstep(1.15, 2.7, ad));
      tmpC.lerp(cMoss2, smoothstep(2.7, 9.0, ad) * (0.55 + 0.45 * n));
      gCol[i * 3] = tmpC.r; gCol[i * 3 + 1] = tmpC.g; gCol[i * 3 + 2] = tmpC.b;
    }
    groundGeo.setAttribute('color', new THREE.BufferAttribute(gCol, 3));
    groundGeo.computeVertexNormals();
    var groundMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    var groundA = new THREE.Mesh(groundGeo, groundMat);
    groundA.position.z = 0;
    var groundB = new THREE.Mesh(groundGeo, groundMat);
    groundB.position.z = -L;
    scene.add(groundA); scene.add(groundB);

    /* ---- карточки игр ---- */
    var order = shuffle(GAMES.slice(), 20261229);
    var maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());

    var matPost = new THREE.MeshLambertMaterial({ color: 0x17130f });
    var matBoard = new THREE.MeshLambertMaterial({ color: 0x1a1611 });
    var matFrame = new THREE.MeshBasicMaterial({ color: 0xc2371a });
    var geoArt = new THREE.PlaneGeometry(CARD_W, CARD_H);
    var geoFrame = new THREE.PlaneGeometry(CARD_W + 0.10, CARD_H + 0.10);
    var geoBoard = new THREE.BoxGeometry(CARD_W + 0.12, CARD_H + 0.12, 0.05);
    var geoPost = new THREE.BoxGeometry(0.085, 1.35, 0.085);

    for (var ci = 0; ci < order.length; ci++) {
      var game = order[ci];
      var z0 = ((ci + 0.35) / order.length) * L;
      var side = (ci % 2) ? 1 : -1;
      var dist = 2.92 + (ci % 3) * 0.24;
      var x = pathX(z0) + side * dist;
      var y = 1.56 + (ci % 2 ? 0.08 : -0.02) + (rnd() - 0.5) * 0.05;

      var grp = new THREE.Group();
      grp.position.set(x, y, z0);
      grp.rotation.set((rnd() - 0.5) * 0.05, -side * (Math.PI / 2 - 0.33) + (rnd() - 0.5) * 0.07, (rnd() - 0.5) * 0.06);

      var post = new THREE.Mesh(geoPost, matPost);
      post.position.set(0, -CARD_H / 2 - 0.58, -0.045);
      grp.add(post);

      var board = new THREE.Mesh(geoBoard, matBoard);
      board.position.z = -0.038;
      grp.add(board);

      var frame = new THREE.Mesh(geoFrame, matFrame);
      frame.position.z = -0.008;
      frame.visible = false;
      grp.add(frame);

      var artMat = new THREE.MeshBasicMaterial({ color: 0xa8946f, map: null, fog: true });
      (function (material, uri) {
        var img = new Image();
        img.onload = function () {
          try {
            var cv = document.createElement('canvas');
            cv.width = 256; cv.height = 384;
            var c2 = cv.getContext('2d');
            c2.filter = 'grayscale(0.86) sepia(0.42) contrast(1.2) brightness(0.78) hue-rotate(-10deg) saturate(1.1)';
            c2.drawImage(img, 0, 0, 256, 384);
            c2.filter = 'none';
            var t = new THREE.CanvasTexture(cv);
            t.colorSpace = THREE.SRGBColorSpace;
            t.anisotropy = maxAniso;
            material.map = t;
            material.needsUpdate = true;
            textures.push(t);
            /* яркая версия — карточка в пасти медведя */
            var cv2 = document.createElement('canvas');
            cv2.width = 256; cv2.height = 384;
            var c3 = cv2.getContext('2d');
            c3.filter = 'grayscale(0.68) sepia(0.32) contrast(1.18) brightness(1.12) hue-rotate(-8deg) saturate(1.2)';
            c3.drawImage(img, 0, 0, 256, 384);
            c3.filter = 'none';
            var t2 = new THREE.CanvasTexture(cv2);
            t2.colorSpace = THREE.SRGBColorSpace;
            t2.anisotropy = maxAniso;
            material.userData.mealTex = t2;
            textures.push(t2);
          } catch (err) {}
        };
        img.src = uri;
      })(artMat, game[2]);

      var art = new THREE.Mesh(geoArt, artMat);
      art.position.z = 0.006;
      grp.add(art);

      scene.add(grp);
      cards.push({
        group: grp, frame: frame, art: art, mat: artMat,
        game: game, x: x, z0: z0, zAbs: z0, eaten: false
      });
    }

    function nearCard(x, z) {
      for (var i = 0; i < cards.length; i++) {
        var c = cards[i];
        var dz = Math.abs(z - c.z0); dz = Math.min(dz, L - dz);
        if (dz < 2.35 && Math.abs(x - c.x) < 2.05) return true;
      }
      return false;
    }

    /* ---- деревья (краденые модели, OpenGameArt CC0: LowPolyTree + pinetree) ---- */
    function treeGeo(group) {
      var g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(group.p, 3));
      g.computeVertexNormals();
      return g;
    }
    var treeDefs = {
      A: {
        bark: { geo: treeGeo(TREES.A.bark), parts: [] },
        leaf: { geo: treeGeo(TREES.A.leaf), parts: [] }
      },
      B: {
        bark: { geo: treeGeo(TREES.B.bark), parts: [] },
        leaf: { geo: treeGeo(TREES.B.leaf), parts: [] }
      }
    };

    var barkCol = new THREE.Color();
    var leafCol = new THREE.Color();

    function placeTree(x, z0, h, type) {
      var rot = rnd() * TAU;
      var tx = (rnd() - 0.5) * 0.09;
      var tz = (rnd() - 0.5) * 0.09;
      var shade = 0.72 + rnd() * 0.5;

      /* кора: тёмная ржавчина */
      barkCol.setHSL(0.05 + rnd() * 0.03, 0.34 + rnd() * 0.16, 0.038 + rnd() * 0.028);
      barkCol.multiplyScalar(shade);

      /* хвоя: оливково-бурая -> ржаво-охристая -> рыжая медь */
      var pick = rnd();
      var hue, sat, lig;
      if (pick < 0.45) {
        hue = 0.16 + rnd() * 0.10; sat = 0.28 + rnd() * 0.15; lig = 0.042 + rnd() * 0.035;
      } else if (pick < 0.85) {
        hue = 0.08 + rnd() * 0.06; sat = 0.44 + rnd() * 0.16; lig = 0.048 + rnd() * 0.035;
      } else {
        hue = 0.03 + rnd() * 0.04; sat = 0.54 + rnd() * 0.18; lig = 0.052 + rnd() * 0.038;
      }
      leafCol.setHSL(hue, sat, lig);
      leafCol.multiplyScalar(shade);

      var sxz = h * 0.74;
      var def = treeDefs[type];
      def.bark.parts.push({ x: x, y: 0, z: z0, sx: sxz, sy: h, sz: sxz, rx: tx, ry: rot, rz: tz, color: barkCol.clone() });
      def.leaf.parts.push({ x: x, y: 0, z: z0, sx: sxz, sy: h, sz: sxz, rx: tx, ry: rot, rz: tz, color: leafCol.clone() });
    }

    function nearCardSmall(x, z) {
      for (var i = 0; i < cards.length; i++) {
        var c = cards[i];
        var dz = Math.abs(z - c.z0); dz = Math.min(dz, L - dz);
        if (dz < 1.35 && Math.abs(x - c.x) < 1.35) return true;
      }
      return false;
    }

    /* взрослые ели (крона не должна залезать на тропу) */
    for (var ti = 0; ti < 230; ti++) {
      var tz = rnd() * L;
      var tside = rnd() < 0.5 ? -1 : 1;
      var tdist = 3.35 + Math.pow(rnd(), 1.5) * 22;
      var tx2 = pathX(tz) + tside * tdist;
      if (nearCard(tx2, tz)) continue;
      placeTree(tx2, tz, 5.5 + rnd() * 6.0, rnd() < 0.5 ? 'A' : 'B');
    }
    /* подлесок — молодые ёлочки у самой тропы */
    for (var si = 0; si < 70; si++) {
      var sz2 = rnd() * L;
      var sside = rnd() < 0.5 ? -1 : 1;
      var sdist = 1.9 + rnd() * 4.5;
      var sx2 = pathX(sz2) + sside * sdist;
      if (nearCard(sx2, sz2) || nearCardSmall(sx2, sz2)) continue;
      placeTree(sx2, sz2, 0.9 + rnd() * 1.9, rnd() < 0.5 ? 'A' : 'B');
    }
    /* великаны, уходящие кроной в туман */
    for (var gi = 0; gi < 28; gi++) {
      var gz = rnd() * L;
      var gside = rnd() < 0.5 ? -1 : 1;
      var gdist = 5.8 + rnd() * 18;
      var gx2 = pathX(gz) + gside * gdist;
      if (nearCard(gx2, gz)) continue;
      placeTree(gx2, gz, 14 + rnd() * 9, rnd() < 0.6 ? 'B' : 'A');
    }

    function makeInstanced(geo, mat, parts) {
      var mesh = new THREE.InstancedMesh(geo, mat, parts.length);
      mesh.frustumCulled = false;
      var obj = new THREE.Object3D();
      var zArr = new Float32Array(parts.length);
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i];
        obj.position.set(p.x, p.y, p.z);
        obj.rotation.set(p.rx, p.ry, p.rz);
        obj.scale.set(p.sx, p.sy, p.sz);
        obj.updateMatrix();
        mesh.setMatrixAt(i, obj.matrix);
        mesh.setColorAt(i, p.color);
        zArr[i] = p.z;
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      scene.add(mesh);
      instanced.push({ mesh: mesh, z: zArr });
      return mesh;
    }

    var treeMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    ['A', 'B'].forEach(function (type) {
      ['bark', 'leaf'].forEach(function (partName) {
        var def = treeDefs[type][partName];
        if (def.parts.length) makeInstanced(def.geo, treeMat, def.parts);
      });
    });

    /* ---- валуны / кочки у тропы ---- */
    var bushParts = [];
    var bushCol = new THREE.Color();
    for (var bi = 0; bi < 60; bi++) {
      var bz = rnd() * L;
      var bside = rnd() < 0.5 ? -1 : 1;
      var bdist = 1.85 + rnd() * 4.2;
      var bx = pathX(bz) + bside * bdist;
      var bs = 0.32 + rnd() * 0.7;
      bushCol.setHSL(0.065 + rnd() * 0.05, 0.24 + rnd() * 0.14, 0.03 + rnd() * 0.024);
      bushParts.push({
        x: bx, y: -0.05 + rnd() * 0.08, z: bz, sx: bs * (0.9 + rnd() * 0.5), sy: bs * (0.55 + rnd() * 0.35), sz: bs,
        rx: rnd() * 0.5, ry: rnd() * TAU, rz: rnd() * 0.5, color: bushCol.clone()
      });
    }
    makeInstanced(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ flatShading: true }), bushParts);

    /* ---- туманные слои ---- */
    var mistTex = radialTexture([[0, 'rgba(255,255,255,0.55)'], [0.35, 'rgba(255,255,255,0.34)'], [0.72, 'rgba(255,255,255,0.10)'], [1, 'rgba(255,255,255,0)']]);
    for (var mi = 0; mi < 16; mi++) {
      var msm = new THREE.SpriteMaterial({
        map: mistTex, color: 0x6a5844, transparent: true, opacity: 0.06,
        depthWrite: false, fog: false
      });
      var spr = new THREE.Sprite(msm);
      var mz = (mi / 16) * L + rnd() * 8;
      var mw = 10 + rnd() * 12;
      spr.scale.set(mw, 3.2 + rnd() * 2.6, 1);
      scene.add(spr);
      mists.push({
        spr: spr, z0: mz, xoff: (rnd() - 0.5) * 9, y: 1.0 + rnd() * 2.4,
        op: 0.055 + rnd() * 0.06, ph: rnd() * TAU, sp: 0.04 + rnd() * 0.05
      });
    }

    /* ---- пылинки / споры ---- */
    var PN = 190;
    var pPos = new Float32Array(PN * 3);
    for (var pi = 0; pi < PN; pi++) {
      pBase.push({
        xoff: (rnd() - 0.5) * 22, y0: rnd() * 5.5, z0: rnd() * L,
        ph: rnd() * TAU, sp: 0.25 + rnd() * 0.6, amp: 0.25 + rnd() * 0.9,
        vy: 0.04 + rnd() * 0.08
      });
    }
    var pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    var dotTex = radialTexture([[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,0.7)'], [1, 'rgba(255,255,255,0)']]);
    particles = new THREE.Points(pGeo, new THREE.PointsMaterial({
      map: dotTex, color: 0xe0b878, size: 0.11, sizeAttenuation: true,
      transparent: true, opacity: 0.6, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: true
    }));
    particles.frustumCulled = false;
    scene.add(particles);

    /* ---- маяк вдалеке ---- */
    var glowTex = radialTexture([[0, 'rgba(255,255,255,1)'], [0.18, 'rgba(255,255,255,0.75)'], [0.48, 'rgba(255,255,255,0.22)'], [1, 'rgba(255,255,255,0)']]);
    beacon = new THREE.Group();
    function mkSprite(col, op, sc) {
      var sm = new THREE.SpriteMaterial({
        map: glowTex, color: col, transparent: true, opacity: op,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false
      });
      var s = new THREE.Sprite(sm);
      s.scale.set(sc, sc, 1);
      return s;
    }
    var halo = mkSprite(0x1a4a9c, 0.5, 40);
    halo.scale.set(48, 40, 1);
    var mid = mkSprite(0x3f86ff, 0.72, 8);
    var core = mkSprite(0xcfe6ff, 0.96, 1.8);
    beacon.add(halo); beacon.add(mid); beacon.add(core);
    beacon.userData = { halo: halo, mid: mid, core: core };

    var bLight = new THREE.PointLight(0x2a66ff, 3.4, 40, 1.5);
    beacon.add(bLight);
    beacon.userData.light = bLight;
    scene.add(beacon);

    /* ---- медведь (модель Bear.fbx, CC BY 4.0, OpenGameArt) ---- */
    var bearGeo = new THREE.BufferGeometry();
    bearGeo.setAttribute('position', new THREE.Float32BufferAttribute(BEAR.p, 3));
    bearGeo.computeVertexNormals();
    var bearScale = 2.15;
    bear = new THREE.Group();
    var bearMat = new THREE.MeshLambertMaterial({ color: 0x4c3828, flatShading: true, emissive: 0x0a0705, side: THREE.DoubleSide });
    var bearMesh = new THREE.Mesh(bearGeo, bearMat);
    bearMesh.scale.set(bearScale * 0.94, bearScale, bearScale * 1.04);
    bear.add(bearMesh);

    /* глаза на морде */
    for (var bei = 0; bei < 2; bei++) {
      var em = new THREE.SpriteMaterial({
        map: glowTex, color: 0xff2a12, transparent: true, opacity: 0.9,
        depthWrite: false, blending: THREE.AdditiveBlending, fog: false
      });
      var es = new THREE.Sprite(em);
      es.scale.set(0.11, 0.11, 1);
      es.position.set((bei ? 0.155 : -0.155) * bearScale, 0.815 * bearScale, -0.745 * bearScale * 1.04);
      bear.add(es);
      bearEyes.push(es);
    }

    /* клыки */
    var toothGeo = new THREE.ConeGeometry(0.042, 0.17, 4, 1);
    var toothMat = new THREE.MeshLambertMaterial({ color: 0xd6cab0, flatShading: true, emissive: 0x1a1610 });
    var mealZ = -0.86 * bearScale * 1.04 - 0.10;
    for (var ti2 = 0; ti2 < 4; ti2++) {
      var upper = ti2 < 2;
      var tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.position.set((ti2 % 2 ? 1 : -1) * (upper ? 0.2 : 0.16), upper ? 1.575 : 0.545, mealZ - 0.03);
      tooth.rotation.x = upper ? Math.PI : 0;
      tooth.scale.setScalar(upper ? 1.15 : 1.0);
      bear.add(tooth);
      bearTeeth.push(tooth);
    }

    /* карточка в пасти */
    bearMealMat = new THREE.MeshBasicMaterial({ color: 0xffffff, map: null, side: THREE.DoubleSide, fog: true });
    bearMeal = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 1.08), bearMealMat);
    bearMeal.position.set(0, 1.06, mealZ);
    bearMeal.rotation.set(-0.1, Math.PI, 0.12);
    bearMeal.visible = false;
    bear.add(bearMeal);
    scene.add(bear);

    /* тень под медведем */
    var shadowTex = radialTexture([[0, 'rgba(255,255,255,1)'], [0.45, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']]);
    bearShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 3.4),
      new THREE.MeshBasicMaterial({ map: shadowTex, color: 0x000000, transparent: true, opacity: 0.8, depthWrite: false })
    );
    bearShadow.rotation.x = -Math.PI / 2;
    bearShadow.position.y = 0.30;
    scene.add(bearShadow);

    /* лампа позади: злой красный свет */
    bearLamp = new THREE.Group();
    var lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff6a42 }));
    bearLamp.add(lampBulb);
    var lampCap = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.24, 6, 1), new THREE.MeshLambertMaterial({ color: 0x16120e, flatShading: true }));
    lampCap.position.y = 0.22;
    bearLamp.add(lampCap);
    var lampHalo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTex, color: 0xff2f14, transparent: true, opacity: 0.8,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false
    }));
    lampHalo.scale.set(3.0, 3.0, 1);
    bearLamp.add(lampHalo);
    bearLamp.userData.halo = lampHalo;
    bearGlow = new THREE.PointLight(0xff2a12, 3.6, 20, 1.35);
    bearLamp.add(bearGlow);
    scene.add(bearLamp);

    /* ---- пустошь позади: пепел и мёртвые стволы ---- */
    var ashGeo = new THREE.PlaneGeometry(96, L, 26, 44);
    ashGeo.rotateX(-Math.PI / 2);
    ashGeo.translate(0, 0, L / 2); /* локально z в [0, L] — назад от камеры */
    var aPos = ashGeo.attributes.position;
    var aCol = new Float32Array(aPos.count * 3);
    var cAsh1 = new THREE.Color(0x3c342c);
    var cAsh2 = new THREE.Color(0x1c1814);
    var cAsh3 = new THREE.Color(0x0a0908);
    var cTmp = new THREE.Color();
    for (var ai = 0; ai < aPos.count; ai++) {
      var ax = aPos.getX(ai), az = aPos.getZ(ai);
      var au = (az / L) * TAU;
      var an = 0.5 + 0.5 * Math.sin(au * 3 + ax * 0.31 + 0.7) * Math.sin(au * 7 - ax * 0.18);
      aPos.setY(ai, an * 0.14 + 0.08 * Math.sin(ax * 0.22 + au * 5));
      cTmp.copy(cAsh1).lerp(cAsh2, 0.3 + 0.55 * an);
      cTmp.lerp(cAsh3, Math.max(0, Math.sin(ax * 0.45 + az * 0.27 + 2.0)) * 0.55);
      aCol[ai * 3] = cTmp.r; aCol[ai * 3 + 1] = cTmp.g; aCol[ai * 3 + 2] = cTmp.b;
    }
    ashGeo.setAttribute('color', new THREE.BufferAttribute(aCol, 3));
    ashGeo.computeVertexNormals();
    ashMesh = new THREE.Mesh(ashGeo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    ashMesh.position.set(0, 0.04, 0);
    scene.add(ashMesh);

    var deadGeo = new THREE.CylinderGeometry(0.5, 1, 1, 6, 1);
    deadGeo.translate(0, 0.5, 0);
    deadParts = [];
    var deadRnd = mulberry32(0xBEEF);
    var deadCol = new THREE.Color();
    for (var di = 0; di < 46; di++) {
      var dOff = 2.4 + Math.pow(deadRnd(), 1.25) * 54;
      deadCol.setHSL(0.055 + deadRnd() * 0.03, 0.07 + deadRnd() * 0.06, 0.028 + deadRnd() * 0.035);
      deadParts.push({
        off: dOff,
        side: deadRnd() < 0.5 ? -1 : 1,
        dist: 2.2 + Math.pow(deadRnd(), 1.3) * 22,
        tx: (deadRnd() - 0.5) * 0.24, ry: deadRnd() * TAU, tz: (deadRnd() - 0.5) * 0.24,
        h: 2.4 + Math.pow(deadRnd(), 1.6) * 9.5,
        r: 0.11 + deadRnd() * 0.3,
        color: deadCol.clone()
      });
    }
    for (var pi2 = 0; pi2 < 24; pi2++) {
      deadCol.setHSL(0.055, 0.08, 0.026 + deadRnd() * 0.028);
      deadParts.push({
        off: 1.6 + deadRnd() * 28,
        side: deadRnd() < 0.5 ? -1 : 1,
        dist: 1.4 + deadRnd() * 13,
        tx: (deadRnd() - 0.5) * 0.12, ry: deadRnd() * TAU, tz: (deadRnd() - 0.5) * 0.12,
        h: 0.35 + deadRnd() * 0.85,
        r: 0.22 + deadRnd() * 0.3,
        color: deadCol.clone()
      });
    }
    deadMesh = new THREE.InstancedMesh(deadGeo, new THREE.MeshLambertMaterial({ flatShading: true }), deadParts.length);
    deadMesh.frustumCulled = false;
    _dObj = new THREE.Object3D();
    for (var dj = 0; dj < deadParts.length; dj++) {
      _dObj.position.set(0, -50, 0);
      _dObj.updateMatrix();
      deadMesh.setMatrixAt(dj, _dObj.matrix);
      deadMesh.setColorAt(dj, deadParts[dj].color);
    }
    if (deadMesh.instanceColor) deadMesh.instanceColor.needsUpdate = true;
    scene.add(deadMesh);

    layout();
  }

  /* ============================================================
     КАДР
     ============================================================ */
  var _v = null, _dir = null;

  function updateHover() {
    var best = null, bestD = 1e9;
    var hasMouse = st.hasMouse && !st.hidden && !st.rmb && Math.abs(st.turn) < 0.35;
    if (hasMouse) {
      var nx = (st.mx / W) * 2 - 1;
      var ny = -((st.my / H) * 2 - 1);
      var hw = CARD_W / 2, hh = CARD_H / 2;
      var corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
      for (var i = 0; i < cards.length; i++) {
        var c = cards[i];
        if (c.eaten) continue;
        var g = c.group;
        var dx = g.position.x - camera.position.x;
        var dy = g.position.y - camera.position.y;
        var dz = g.position.z - camera.position.z;
        var d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > 44 || d < 0.7) continue;
        var minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9, ok = true;
        for (var k = 0; k < 4; k++) {
          _v.set(corners[k][0], corners[k][1], 0).applyMatrix4(g.matrixWorld).project(camera);
          if (_v.z > 1 || _v.z < -1) { ok = false; break; }
          if (_v.x < minX) minX = _v.x;
          if (_v.x > maxX) maxX = _v.x;
          if (_v.y < minY) minY = _v.y;
          if (_v.y > maxY) maxY = _v.y;
        }
        if (!ok) continue;
        if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
        if (d < bestD) { bestD = d; best = c; }
      }
    }
    setHover(best);
  }

  function setHover(card) {
    if (st.hovered === card) return;
    if (st.hovered) {
      st.hovered.frame.visible = false;
      st.hovered.mat.color.setHex(0xa8946f);
    }
    st.hovered = card;
    if (card) {
      card.frame.visible = true;
      card.mat.color.setHex(0xffffff);
      st.speed = Math.min(st.speed, 0.45);
      if (pickNameEl) pickNameEl.textContent = card.game[1];
      if (pickEl) pickEl.classList.add('kl-on');
      if (renderer && renderer.domElement) renderer.domElement.style.cursor = 'pointer';
    } else {
      if (pickEl) pickEl.classList.remove('kl-on');
      if (renderer && renderer.domElement) renderer.domElement.style.cursor = 'default';
    }
  }

  function clearHover() { setHover(null); }

  /* медведь съедает карточку, мимо которой прошли */
  function eatCard(card) {
    if (card.eaten) return;
    card.eaten = true;
    card.group.visible = false;
    if (st.hovered === card) setHover(null);
    st.bearChew = 8.0;
    if (bearMeal && bearMealMat) {
      var mt = (card.mat.userData && card.mat.userData.mealTex) || card.mat.map;
      if (mt) {
        bearMealMat.map = mt;
        bearMealMat.needsUpdate = true;
      }
    }
    if (bearMeal) bearMeal.visible = true;
  }
  function reviveCard(card) {
    card.eaten = false;
    card.group.visible = true;
  }

  function frame(ts) {
    if (st.hidden || !st.mounted || !renderer) { st.raf = 0; return; }
    if (!st.last) st.last = ts;
    var dt = Math.min(0.05, Math.max(0.001, (ts - st.last) / 1000));
    st.last = ts;

    if (!document.hidden) {
      st.time += dt;

      /* обзор: S/↓ — обернуться назад, ПКМ+мышь — свободно осмотреться */
      var turnGoal = st.lookBack ? Math.PI : st.turnTarget;
      var tk = 1 - Math.exp(-dt * 6.5);
      st.turn += (turnGoal - st.turn) * tk;
      st.pitchLook += (st.pitchTarget - st.pitchLook) * tk;

      /* скорость и шаг: стоим, если наведена карточка или мы обернулись/осматриваемся */
      st.speedTarget = (st.hovered || st.rmb || st.lookBack || Math.abs(st.turn) > 0.22) ? 0 : 1;
      var k = 1 - Math.exp(-dt * (st.speedTarget === 0 ? 16 : 6));
      st.speed += (st.speedTarget - st.speed) * k;
      st.walked += dt * st.speed * WALK;
      st.stepPhase += dt * st.speed * TAU * 1.9;

      var camZ = -(st.walked % L);
      var camX = pathX(camZ);

      /* взгляд за мышью */
      var lk = 1 - Math.exp(-dt * 4.5);
      var tx = 0, ty = 0;
      if (st.hasMouse) {
        tx = clamp((st.mx / W - 0.5) * 2, -1, 1);
        ty = clamp((st.my / H - 0.5) * 2, -1, 1);
      }
      st.lookX += (tx - st.lookX) * lk;
      st.lookY += (ty - st.lookY) * lk;

      var bob = Math.sin(st.stepPhase) * 0.048 * st.speed;
      var sway = Math.cos(st.stepPhase * 0.5) * 0.03 * st.speed;
      camera.position.set(camX + sway, EYE + bob, camZ);
      var baseYaw = Math.atan(pathDX(camZ)) * 0.85;
      var yaw = baseYaw - st.lookX * 0.12 + st.turn;
      var pitch = -0.035 - st.lookY * 0.075 + st.pitchLook + Math.abs(Math.sin(st.stepPhase)) * 0.004 * st.speed;
      camera.rotation.set(pitch, yaw, Math.sin(st.stepPhase * 0.5) * 0.010 * st.speed);

      /* небо и фонарик следуют за камерой */
      sky.position.copy(camera.position);
      camFill.position.copy(camera.position);

      camera.getWorldDirection(_dir);
      spot.position.copy(camera.position);
      spot.position.y -= 0.12;
      spot.target.position.copy(camera.position).addScaledVector(_dir, 13);
      spot.target.position.y -= 1.3;
      spot.target.updateMatrixWorld();
      spot.intensity = 3.45 + Math.sin(st.time * 31.0) * 0.12 + Math.sin(st.time * 17.3 + 1.2) * 0.08;

      /* инстансы: сдвигаем только z */
      for (var ii = 0; ii < instanced.length; ii++) {
        var inst = instanced[ii];
        var arr = inst.mesh.instanceMatrix.array;
        var zs = inst.z;
        for (var j = 0; j < zs.length; j++) arr[j * 16 + 14] = wrapZ(zs[j], camZ);
        inst.mesh.instanceMatrix.needsUpdate = true;
      }

      /* карточки */
      for (var ci = 0; ci < cards.length; ci++) {
        var c = cards[ci];
        c.group.position.z = wrapZ(c.z0, camZ);
      }

      /* пройденные мимо карточки — в пасть медведю */
      var sW = st.walked % L;
      for (var ec = 0; ec < cards.length; ec++) {
        var ccard = cards[ec];
        var ds = sW + ccard.z0 - L;
        if (!ccard.eaten && ds > 6.5) eatCard(ccard);
        else if (ccard.eaten && ds <= 0) reviveCard(ccard);
      }

      /* пустошь позади: пепел и мёртвые стволы следуют за камерой */
      if (ashMesh) ashMesh.position.z = camZ;
      if (deadMesh) {
        for (var dj2 = 0; dj2 < deadParts.length; dj2++) {
          var dp = deadParts[dj2];
          var dzW = camZ + dp.off;
          _dObj.position.set(pathX(dzW) + dp.side * dp.dist, 0, dzW);
          _dObj.rotation.set(dp.tx, dp.ry, dp.tz);
          _dObj.scale.set(dp.r, dp.h, dp.r);
          _dObj.updateMatrix();
          deadMesh.setMatrixAt(dj2, _dObj.matrix);
        }
        deadMesh.instanceMatrix.needsUpdate = true;
      }

      /* медведь идёт по пятам */
      if (bear) {
        var bearZ = camZ + 7.9 + Math.sin(st.time * 0.7) * 0.2;
        var bearX = pathX(bearZ) + Math.sin(st.time * 0.9) * 0.16;
        var bWalk = st.stepPhase * 0.92 + 1.2;
        var bobB = Math.abs(Math.sin(bWalk)) * 0.075 * st.speed;
        var bYaw = Math.atan(pathDX(bearZ)) * 0.85;
        var chewT = st.bearChew > 0 ? Math.min(1, st.bearChew * 1.2) : 0;
        var watched = Math.abs(st.turn) > 1.2;   /* ты обернулся и смотришь на него */
        bear.position.set(bearX, bobB - chewT * 0.10 - (watched ? 0.02 : 0), bearZ);
        bear.rotation.set(
          chewT * (0.06 + Math.sin(st.time * 9.0) * 0.06) + (watched ? 0.06 : 0),
          bYaw + (chewT ? Math.sin(st.time * 21.0) * 0.10 * chewT : 0),
          Math.sin(bWalk) * 0.035 * st.speed + (chewT ? Math.sin(st.time * 26.0) * 0.045 * chewT : 0)
        );
        for (var tji = 0; tji < bearTeeth.length; tji++) bearTeeth[tji].visible = st.bearChew > 0;
        if (bearShadow) bearShadow.position.set(bearX, 0.30, bearZ);
        if (st.bearChew > 0) {
          st.bearChew = Math.max(0, st.bearChew - dt);
        }
        if (bearMeal) {
          if (st.bearChew > 0) {
            bearMeal.visible = true;
            bearMeal.rotation.set(-0.12 + Math.sin(st.time * 17.0) * 0.07, Math.PI, 0.12 + Math.sin(st.time * 24.0) * 0.13 * chewT);
            bearMeal.position.x = Math.sin(st.time * 24.0) * 0.03;
            bearMeal.position.y = 1.06 + Math.sin(st.time * 12.0) * 0.025;
          } else if (bearMeal.visible) {
            bearMeal.visible = false;
          }
        }
        for (var bei2 = 0; bei2 < bearEyes.length; bei2++) {
          bearEyes[bei2].material.opacity = 0.5 + 0.3 * (0.5 + 0.5 * Math.sin(st.time * 3.6 + bei2 * 2.1)) + (watched ? 0.25 : 0);
        }
        /* лампа: висящий красный фонарь позади медведя */
        if (bearLamp) {
          var lampFlick = 0.86 + 0.10 * Math.sin(st.time * 13.0) + 0.06 * Math.sin(st.time * 7.3 + 1.2) - 0.10 * Math.max(0, Math.sin(st.time * 0.9 + 2.0));
          bearLamp.position.set(bearX + 0.55 + Math.sin(st.time * 0.8) * 0.06, 3.5 + Math.sin(st.time * 1.1) * 0.05, bearZ + 2.2);
          bearLamp.rotation.z = Math.sin(st.time * 0.9) * 0.12;
          if (bearGlow) bearGlow.intensity = 3.6 * lampFlick;
          if (bearLamp.userData.halo) bearLamp.userData.halo.material.opacity = 0.78 * lampFlick;
        }
      }

      /* туман */
      for (var mi = 0; mi < mists.length; mi++) {
        var m = mists[mi];
        var mz = wrapZ(m.z0, camZ);
        m.spr.position.set(pathX(m.z0) + m.xoff + Math.sin(st.time * m.sp + m.ph) * 1.1, m.y, mz);
        m.spr.material.opacity = m.op * (0.75 + 0.25 * Math.sin(st.time * 0.13 + m.ph));
      }

      /* маяк */
      var bdist = 48;
      var bz = camZ - Math.cos(baseYaw) * bdist;
      var bx = camX - Math.sin(baseYaw) * bdist + Math.sin(st.time * 0.21) * 0.6;
      var by = 2.6 + Math.sin(st.time * 0.53) * 0.22;
      beacon.position.set(bx, by, bz);
      var pulse = 0.82 + 0.18 * Math.sin(st.time * 2.3);
      var flick = 0.92 + 0.08 * Math.sin(st.time * 13.0) * Math.sin(st.time * 5.3 + 1.0);
      beacon.userData.halo.material.opacity = 0.46 * pulse;
      beacon.userData.mid.material.opacity = 0.7 * flick;
      beacon.userData.core.material.opacity = 0.95 * flick;
      beacon.userData.light.intensity = 3.6 * pulse * flick;

      /* пылинки */
      var pp = particles.geometry.attributes.position.array;
      for (var pi = 0; pi < pBase.length; pi++) {
        var b = pBase[pi];
        var pzz = wrapZ(b.z0, camZ);
        pp[pi * 3] = pathX(b.z0) + b.xoff + Math.sin(st.time * b.sp + b.ph) * b.amp;
        pp[pi * 3 + 1] = 0.25 + ((b.y0 + st.time * b.vy) % 5.6);
        pp[pi * 3 + 2] = pzz;
      }
      particles.geometry.attributes.position.needsUpdate = true;

      /* матрицы и наведение */
      scene.updateMatrixWorld(true);
      updateHover();

      renderer.render(scene, camera);
    }

    st.raf = requestAnimationFrame(frame);
  }

  /* ============================================================
     DOM / UI
     ============================================================ */
  function buildDom() {
    root = document.createElement('div');
    root.id = 'kl-forest';
    root.className = 'kl-boot';
    root.innerHTML =
      '<canvas class="kl-gl"></canvas>' +
      '<div class="kl-grain"></div>' +
      '<div class="kl-scan"></div>' +
      '<div class="kl-vig"></div>' +
      '<div class="kl-hud">' +
        '<div class="kl-brand">' +
          '<span class="kl-dot"></span>' +
          '<span class="kl-brand-txt">ЛЕС</span>' +
          '<span class="kl-brand-sub">// библиотека steam</span>' +
        '</div>' +
        '<div class="kl-meta">игр в лесу: <b>' + GAMES.length + '</b></div>' +
      '</div>' +
      '<div class="kl-bottom">' +
        '<div class="kl-pick" id="kl-pick">' +
          '<span class="kl-pick-arrow">&#9656;</span>' +
          '<span class="kl-pick-name" id="kl-pick-name"></span>' +
          '<span class="kl-pick-go">— запустить</span>' +
        '</div>' +
        '<div class="kl-keys">' +
          '<span><span class="kl-key kl-clickable" id="kl-exit">TAB</span> выйти в steam</span>' +
          '<span><span class="kl-key">S</span> обернуться</span>' +
          '<span><span class="kl-key">ПКМ</span> осмотреться</span>' +
          '<span><span class="kl-key">~</span> вернуться в лес</span>' +
          '<span>клик по игре — запуск</span>' +
        '</div>' +
      '</div>';

    document.body.appendChild(root);

    pickEl = root.querySelector('#kl-pick');
    pickNameEl = root.querySelector('#kl-pick-name');
    metaEl = root.querySelector('.kl-meta');

    root.querySelector('#kl-exit').addEventListener('click', function () { setHidden(true); });

    var canvas = root.querySelector('.kl-gl');
    canvas.addEventListener('click', function (ev) {
      ev.preventDefault();
      if (st.hovered && !st.rmb) launch(st.hovered.game);
    });
    root.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });

    st.walked = 0;
    st.speed = 1;
    st.speedTarget = 1;
    st.hovered = null;
    st.hasMouse = false;
    st.stepPhase = 0;
    st.time = 0;
    st.last = 0;
    st.turn = 0; st.turnTarget = 0; st.pitchLook = 0; st.pitchTarget = 0;
    st.lookBack = false; st.rmb = false;
    st.bearChew = 0;
    bear = null; bearMeal = null; bearMealMat = null; bearEyes = []; bearShadow = null; bearGlow = null; bearTeeth = []; bearLamp = null;
    ashMesh = null; deadMesh = null; deadParts = []; _dObj = null;

    _v = new THREE.Vector3();
    _dir = new THREE.Vector3();

    buildWorld();
    layout();

    /* кнопка возврата, живёт отдельно от сцены */
    retEl = document.createElement('div');
    retEl.id = 'kl-return';
    retEl.innerHTML = '<span class="kl-dot"></span><span>~ вернуться в лес</span>';
    retEl.addEventListener('click', function () { setHidden(false); });
    document.body.appendChild(retEl);

    st.mounted = true;
  }

  function layout() {
    W = Math.max(320, window.innerWidth);
    H = Math.max(240, window.innerHeight);
    if (renderer && camera) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      renderer.setSize(W, H, false);
      camera.aspect = W / H;
      camera.updateProjectionMatrix();
    }
  }

  function disposeWorld() {
    if (renderer) {
      try { renderer.dispose(); } catch (e) {}
    }
    try {
      for (var i = 0; i < textures.length; i++) textures[i].dispose();
    } catch (e2) {}
    renderer = null; scene = null; camera = null;
    cards = []; mists = []; instanced = []; pBase = []; textures = [];
    particles = null; beacon = null; sky = null;
    bear = null; bearMeal = null; bearMealMat = null; bearEyes = []; bearShadow = null; bearGlow = null; bearTeeth = []; bearLamp = null;
    ashMesh = null; deadMesh = null; deadParts = []; _dObj = null;
  }

  /* ---------- управление видимостью ---------- */
  function setHidden(h) {
    if (!st.mounted) return;
    st.hidden = !!h;
    root.classList.remove('kl-boot');
    root.classList.toggle('kl-hidden', st.hidden);
    if (retEl) retEl.classList.toggle('kl-on', st.hidden);
    if (st.hidden) {
      clearHover();
      st.lookBack = false; st.rmb = false; st.turnTarget = 0; st.pitchTarget = 0;
      if (st.raf) { cancelAnimationFrame(st.raf); st.raf = 0; }
    } else {
      st.last = 0;
      if (!st.raf) st.raf = requestAnimationFrame(frame);
    }
  }

  /* ---------- запуск игры ---------- */
  function launch(game) {
    var id = String(game[0]);
    setHidden(true);
    try {
      if (window.SteamClient && window.SteamClient.Apps && window.SteamClient.Apps.RunGame) {
        window.SteamClient.Apps.RunGame(id, '', -1, 100);
        return;
      }
    } catch (e) {}
    try { window.location.href = 'steam://rungameid/' + id; } catch (e2) {}
  }

  /* ---------- ввод ---------- */
  function onKeyDown(e) {
    var tag = e.target && e.target.tagName ? e.target.tagName : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.code === 'Tab' && st.mounted && !st.hidden) {
      e.preventDefault();
      e.stopPropagation();
      setHidden(true);
      return;
    }
    if ((e.code === 'KeyS' || e.code === 'ArrowDown') && st.mounted && !st.hidden) {
      e.preventDefault();
      e.stopPropagation();
      st.lookBack = true;
      return;
    }
    if (e.code === 'Backquote' && st.mounted) {
      e.preventDefault();
      e.stopPropagation();
      setHidden(!st.hidden);
    }
  }

  function onKeyUp(e) {
    if (e.code === 'KeyS' || e.code === 'ArrowDown') st.lookBack = false;
  }

  function onMouseMove(e) {
    if (!st.mounted || st.hidden) return;
    if (st.rmb) {
      var dx = e.clientX - st.lastMx;
      var dy = e.clientY - st.lastMy;
      st.lastMx = e.clientX; st.lastMy = e.clientY;
      st.turnTarget = clamp(st.turnTarget - dx * 0.006, -Math.PI, Math.PI);
      st.pitchTarget = clamp(st.pitchTarget - dy * 0.0045, -0.6, 0.45);
      return;
    }
    st.mx = e.clientX; st.my = e.clientY;
    st.hasMouse = true;
  }

  function onMouseDown(e) {
    if (!st.mounted || st.hidden) return;
    if (e.button === 2) {
      st.rmb = true;
      st.lastMx = e.clientX; st.lastMy = e.clientY;
      st.mx = e.clientX; st.my = e.clientY; st.hasMouse = true;
    }
  }

  function onMouseUp(e) {
    if (e.button === 2 && st.rmb) {
      st.rmb = false;
      st.turnTarget = 0;
      st.pitchTarget = 0;
    }
  }

  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('mousemove', onMouseMove, { passive: true });
  window.addEventListener('mousedown', onMouseDown, true);
  window.addEventListener('mouseup', onMouseUp, true);
  window.addEventListener('mouseleave', function () { st.hasMouse = false; });
  window.addEventListener('resize', function () { if (st.mounted) layout(); });

  /* ---------- запуск / восстановление ---------- */
  function boot() {
    if (!document.body) { setTimeout(boot, 120); return; }
    if (root && document.body.contains(root)) return;
    if (root) disposeWorld();
    root = null; retEl = null;
    st.mounted = false;
    try {
      buildDom();
    } catch (err) {
      console.error('[KlubnikaForest] ошибка сборки сцены', err);
      st.mounted = false;
      if (root && root.parentNode) root.parentNode.removeChild(root);
      root = null;
      return;
    }
    requestAnimationFrame(function () {
      if (!root) return;
      root.classList.remove('kl-boot');
      st.last = 0;
      if (!st.raf) st.raf = requestAnimationFrame(frame);
    });
  }

  boot();

  /* если Steam перерисовал body — вернуть сцену на место */
  setInterval(function () {
    if (!document.body) return;
    if (!root || !document.body.contains(root)) {
      boot();
    }
  }, 2500);
})();
