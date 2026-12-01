/**
 * Day/night cycle — animates the sun through a looping day with key-framed palette blending.
 *
 * Purpose
 *   Owns the clock (timeOfDay 0..1, 0 = midnight, 0.5 = noon) and turns it into the sun/moon
 *   direction, light intensities and colours, sky-dome uniforms, fog colour and the voxel
 *   material's time-of-day tints. All palette colours here are linear (no sRGB conversion).
 *
 * Operations
 *   - PALETTE holds seven keyframes at TIMES = [0, .2, .27, .5, .73, .8, 1] (midnight, predawn,
 *     sunrise, noon, sunset, dusk, midnight) for zenith/horizon/haze/sun colour and the
 *     sun/hemi/fill intensities. keyframe(t) finds the segment once per update; lerpColor and
 *     lerpScalar share it.
 *   - applyNoonSky() re-themes the cycle per planet: noon (index 3) takes the palette sky
 *     outright, sunrise/sunset (indices 2 and 4) lean toward it from the untouched TWILIGHT
 *     copies (so repeated re-theming never drifts); night is left alone.
 *   - update(dt) advances the clock (dayLengthSeconds, default 1200 s, starts at noon), derives
 *     _sunDir (slight downward bias so the sun stays below the horizon at night) and _moonDir
 *     (its opposite), then writes lights, sky uniforms (uSky*, uSunGlow, uSunColor, uNight,
 *     uAurora, uMoonDir, uStarAngle), the fog colour and the renderer clear colour.
 *   - Shadow stability: the shadow-casting light direction (_shadowDir) is only re-synced to the
 *     sun after it has moved SHADOW_DIR_STEP rad (~0.11 deg). A direction that changes every
 *     frame shifts the whole shadow map by sub-texel amounts and makes every edge crawl; the
 *     sky, sun disc and shading still use the smooth _sunDir.
 *   - Low tiers (low, very-low) run with renderer.shadowMap.autoUpdate off, so update() sets
 *     shadowMap.needsUpdate only when the sun height has moved more than 0.009 OR the shadow
 *     frustum centre (sun.target, driven by Atmosphere.followTarget) has moved more than
 *     SHADOW_MOVE (4) units since the last redraw; otherwise walking at noon left a stale map.
 *   - If voxelUniforms is wired, it also pushes uSunDir, uSunAmbient, uFillAmbient, uSunTint
 *     (warm near the horizon) and uAmbientTint (cool at night) to the voxel material.
 *
 * Usage
 *   Constructed in main.ts as new DayNight(atmo, renderer); main.ts sets
 *   dayNight.voxelUniforms = world material userData.uniforms, calls applyNoonSky(sky, sunHex)
 *   on boot and on every palette change, then dayNight.update(dt) each frame. Atmosphere must
 *   exist first (it supplies sun/hemi/fill/sky/scene.fog; see AtmoLike). getNightFactor()
 *   (0 day .. 1 midnight), sunDir (no-alloc, read-only) and getSunDir()/getMoonDir() (clones)
 *   are used by main.ts and ui/hud.ts / ui/settings.ts (time-of-day control).
 *
 * See also: render/lighting.ts (Atmosphere, followTarget), render/sky.ts (the uniforms written
 * here), render/renderer.ts (shadowMap.autoUpdate per tier); CONTRIBUTING.md "9. Sky and lighting".
 */
import * as THREE from 'three';

// Minimal interface for what we need from Atmosphere (lighting.ts).
interface AtmoLike {
    sun: THREE.DirectionalLight;
    hemi: THREE.HemisphereLight;
    fill: THREE.DirectionalLight;
    sky: THREE.Mesh;
    worldSize: number;
    scene: THREE.Scene & { fog: THREE.FogExp2 };
}

/**
 * Key-framed sky/light palettes — all linear colours.
 * timeOfDay: 0=midnight, 0.25=dawn, 0.5=noon, 0.75=dusk, 1=midnight
 */
const TIMES = [0.0, 0.2, 0.27, 0.5, 0.73, 0.8, 1.0];

const PALETTE = {
    // [midnight, predawn, sunrise, noon, sunset, dusk, midnight]
    zenith: [
        new THREE.Color(0x080c18),
        new THREE.Color(0x0e1630),
        new THREE.Color(0x2a3a6a),
        new THREE.Color(0x4878a8),
        new THREE.Color(0x1e2a5a),
        new THREE.Color(0x0e1228),
        new THREE.Color(0x080c18),
    ],
    horizon: [
        new THREE.Color(0x0c0a08),
        new THREE.Color(0x2a1808),
        new THREE.Color(0xe87840),
        new THREE.Color(0xa0b0b8),
        new THREE.Color(0xd85830),
        new THREE.Color(0x281808),
        new THREE.Color(0x0c0a08),
    ],
    haze: [
        new THREE.Color(0x080c10),
        new THREE.Color(0x1e1408),
        new THREE.Color(0xe09050),
        new THREE.Color(0xb0c0c8),
        new THREE.Color(0xe09050),
        new THREE.Color(0x1e1408),
        new THREE.Color(0x080c10),
    ],
    sunColor: [
        new THREE.Color(0xa0b8c0),
        new THREE.Color(0xff8830),
        new THREE.Color(0xff6820),
        new THREE.Color(0xffe8b8),
        new THREE.Color(0xff6820),
        new THREE.Color(0xff8830),
        new THREE.Color(0xa0b8c0),
    ],
    sunIntensity: [0.02, 0.25, 0.75, 1.85, 0.75, 0.25, 0.02],
    hemiIntensity: [0.1, 0.25, 0.55, 1.08, 0.55, 0.25, 0.1],
    fillIntensity: [0.01, 0.05, 0.12, 0.22, 0.12, 0.05, 0.01],
};

/** Untouched copies of the authored twilight keyframes, so re-theming never drifts. */
const TWILIGHT = {
    zenith: PALETTE.zenith.map((c) => c.clone()),
    horizon: PALETTE.horizon.map((c) => c.clone()),
    haze: PALETTE.haze.map((c) => c.clone()),
};
const _c = new THREE.Color();

/** Radians the sun moves before the shadow light follows (~0.11°): stable shadow texels. */
const SHADOW_DIR_STEP = 0.002;
/** Low tiers redraw the (on-demand) shadow map after the viewer moves this many units. */
const SHADOW_MOVE = 4;

export class DayNight {
    timeOfDay: number; // 0–1; 0=midnight, 0.25=sunrise, 0.5=noon, 0.75=sunset
    dayLengthSeconds: number; // default 1200
    /** Wire this to world.meshes.material.userData.uniforms to get time-of-day voxel tints. */
    voxelUniforms: Record<string, { value: any }> | null = null;

    private readonly atmo: AtmoLike;
    private readonly renderer: THREE.WebGLRenderer | null;
    private readonly _sunDir = new THREE.Vector3();
    /** Shadow-casting light direction: the sun's, held between small steps (see update). */
    private readonly _shadowDir = new THREE.Vector3();
    private readonly _moonDir = new THREE.Vector3();
    private readonly _col = new THREE.Color();
    private readonly _fillBase = new THREE.Color(0x8090c0);
    private _shadowSunY = Infinity;
    /** Shadow-frustum centre at the last on-demand redraw (low tiers). */
    private readonly _shadowAt = new THREE.Vector3(Infinity, 0, 0);

    constructor(atmosphere: AtmoLike, renderer?: THREE.WebGLRenderer) {
        this.atmo = atmosphere;
        this.renderer = renderer ?? null;
        this.timeOfDay = 0.5; // start at noon
        this.dayLengthSeconds = 1200;
    }

    /** 0 = full day (noon), 1 = full night (midnight). */
    getNightFactor(): number {
        const d = Math.abs(this.timeOfDay - 0.5) * 2;
        return Math.max(0, (d - 0.3) / 0.7);
    }

    /**
     * Update the noon (index 3) sky keyframes so the day cycle reflects the
     * active palette. Call from onPaletteChange after setVoxelPalette().
     */
    /**
     * Theme the sky cycle. Noon takes the palette's sky outright; sunrise and
     * sunset keep their warm Earth glow but lean toward the theme, so a Neptune
     * dawn is blue-tinged and a Mars dusk rust, rather than every planet sharing
     * one Earth sunrise. Night is left alone — it is near-black on every world.
     */
    applyNoonSky(sky: { zenith: number; horizon: number; haze: number }, sunColorHex: number): void {
        PALETTE.zenith[3].set(sky.zenith);
        PALETTE.horizon[3].set(sky.horizon);
        PALETTE.haze[3].set(sky.haze);
        PALETTE.sunColor[3].set(sunColorHex);
        const lean = (arr: THREE.Color[], i: number, hex: number, k: number) =>
            arr[i]
                .copy(TWILIGHT[arr === PALETTE.zenith ? 'zenith' : arr === PALETTE.horizon ? 'horizon' : 'haze'][i])
                .lerp(_c.set(hex), k);
        for (const i of [2, 4]) {
            lean(PALETTE.zenith, i, sky.zenith, 0.45);
            lean(PALETTE.horizon, i, sky.horizon, 0.35);
            lean(PALETTE.haze, i, sky.haze, 0.35);
        }
    }

    /** Expose sun direction without allocating — callers must not mutate. */
    get sunDir(): THREE.Vector3 {
        return this._sunDir;
    }
    getSunDir(): THREE.Vector3 {
        return this._sunDir.clone();
    }
    getMoonDir(): THREE.Vector3 {
        return this._moonDir.clone();
    }

    update(dt: number): void {
        this.timeOfDay = (this.timeOfDay + dt / this.dayLengthSeconds) % 1;
        const t = this.timeOfDay;
        // Compute keyframe segment once — all lerp calls below share the same t.
        const ia = keyframe(t);

        // Full circle: 0=midnight (sun below), 0.5=noon (sun overhead)
        const a = t * Math.PI * 2;

        this._sunDir
            .set(
                -Math.cos(a),
                Math.sin(a) * 1.1 - 0.1, // slight downward bias keeps sun below horizon at night
                0.3,
            )
            .normalize();

        this._moonDir.copy(this._sunDir).multiplyScalar(-1);

        const atmo = this.atmo;
        const S = atmo.worldSize;

        // Position sun relative to shadow target so followTarget() keeps working.
        // The shadow light's direction is held until the sun has moved a small step
        // (SHADOW_DIR_STEP). A direction that changes every frame shifts the whole
        // shadow map by a fraction of a texel each frame — every edge crawls and
        // shimmers even when standing still, and texel-snapping the frustum can't
        // help because the snap grid itself rotates. The sky, sun disc and shading
        // still use the smooth _sunDir.
        if (this._shadowDir.lengthSq() === 0 || this._shadowDir.angleTo(this._sunDir) > SHADOW_DIR_STEP)
            this._shadowDir.copy(this._sunDir);
        atmo.sun.position
            .copy(this._shadowDir)
            .multiplyScalar(S * 1.1)
            .add(atmo.sun.target.position);
        atmo.sun.updateMatrixWorld();

        // Intensities
        atmo.sun.intensity = lerpScalar(PALETTE.sunIntensity, ia);
        atmo.hemi.intensity = lerpScalar(PALETTE.hemiIntensity, ia);
        atmo.fill.intensity = lerpScalar(PALETTE.fillIntensity, ia);

        // Colours
        lerpColor(PALETTE.sunColor, ia, this._col);
        atmo.sun.color.copy(this._col);
        atmo.fill.color.copy(this._col).lerp(this._fillBase, 0.6);

        // Sky dome uniforms
        const skyMat = atmo.sky.material as THREE.ShaderMaterial;
        lerpColor(PALETTE.zenith, ia, skyMat.uniforms['uSkyZenith'].value as THREE.Color);
        lerpColor(PALETTE.horizon, ia, skyMat.uniforms['uSkyHorizon'].value as THREE.Color);
        lerpColor(PALETTE.haze, ia, skyMat.uniforms['uSkyNadir'].value as THREE.Color);
        // Keep the sun glow direction in sync with the animated sun
        (skyMat.uniforms['uSunDirWorld'].value as THREE.Vector3).copy(this._sunDir);
        // uSunGlow: scale by current intensity so the halo fades at night
        const glowScale = Math.max(0, this._sunDir.y) * atmo.sun.intensity * 0.087;
        lerpColor(PALETTE.sunColor, ia, this._col);
        (skyMat.uniforms['uSunGlow'].value as THREE.Color).copy(this._col).multiplyScalar(glowScale);
        // uSunColor: used for limb glow halo and disc, fades to black at night
        const sunColorScale = Math.max(0, this._sunDir.y + 0.15);
        (skyMat.uniforms['uSunColor'].value as THREE.Color).copy(this._col).multiplyScalar(sunColorScale);

        // Night sky uniforms
        const nightF = this.getNightFactor();
        skyMat.uniforms['uNight'].value = nightF;
        // Aurora fades in as deep night deepens (nightF > 0.5 → full at nightF = 1)
        skyMat.uniforms['uAurora'].value = Math.max(0, (nightF - 0.5) / 0.5);
        skyMat.uniforms['uAuroraTime'].value += dt * 0.3;
        (skyMat.uniforms['uMoonDir'].value as THREE.Vector3).copy(this._moonDir);
        skyMat.uniforms['uStarAngle'].value =
            ((skyMat.uniforms['uStarAngle'].value as number) + dt * 0.0001) % (Math.PI * 2);

        skyMat.needsUpdate = false; // values are mutable; no recompile needed

        // Fog colour tracks the haze palette
        lerpColor(PALETTE.haze, ia, atmo.scene.fog.color);

        // Renderer clear colour (used for the brief gap before the sky dome covers it)
        if (this.renderer) {
            this.renderer.setClearColor(atmo.scene.fog.color);
            // When shadowMap.autoUpdate is off (very-low tier) only re-render shadows
            // when the sun has moved enough to be visible (~0.5° in Y).
            // The frustum also follows the viewer (Atmosphere.followTarget), so redraw
            // when it has slid a few units too — otherwise walking or flying at
            // noon (sun ~still) left the low tiers with a stale map whose shadows
            // slid with the viewer and ran out past the old frustum.
            if (!this.renderer.shadowMap.autoUpdate) {
                const tgt = atmo.sun.target.position;
                if (
                    Math.abs(this._sunDir.y - this._shadowSunY) > 0.009 ||
                    tgt.distanceToSquared(this._shadowAt) > SHADOW_MOVE * SHADOW_MOVE
                ) {
                    this._shadowSunY = this._sunDir.y;
                    this._shadowAt.copy(tgt);
                    this.renderer.shadowMap.needsUpdate = true;
                }
            }
        }

        // Push time-of-day tints to the voxel material.
        if (this.voxelUniforms) {
            const vu = this.voxelUniforms;
            // Live sun direction
            vu['uSunDir'].value.copy(this._sunDir);
            // Sun intensity: scales diffuse boost with elevation
            const elev = Math.max(0, this._sunDir.y);
            vu['uSunAmbient'].value = 0.08 + elev * 0.18;
            // Fill ambient: slightly higher at night to prevent total black (moon bounce)
            vu['uFillAmbient'].value = 0.04 + (1 - elev) * 0.04;
            // Sun tint: warm orange-gold at horizon, neutral white at noon
            const horizonWarm = Math.pow(Math.max(0, 1 - elev * 2.5), 2);
            lerpColor(PALETTE.sunColor, ia, this._col);
            vu['uSunTint'].value.set(
                1.0 + (this._col.r - 1.0) * horizonWarm * 0.6,
                1.0 + (this._col.g - 1.0) * horizonWarm * 0.6,
                1.0 + (this._col.b - 1.0) * horizonWarm * 0.6,
            );
            // Ambient tint: cool blue at night, neutral at day
            const night = this.getNightFactor();
            vu['uAmbientTint'].value.set(1.0 - night * 0.08, 1.0 - night * 0.04, 1.0 + night * 0.12);
            // Snow sun-glow (voxel SNOW_GLOW_GLSL): follows the CLOCK-keyframed sun, like the
            // sky does — 1 at noon, ~0.4 at sunrise/sunset, 0 at night — tinted by the keyframed
            // sun colour (gold at the ends of the day, white at noon: alpenglow for free).
            // Not _sunDir.y: the world-space sun arc runs ahead of the clock (it is overhead at
            // 06:00 and below the world horizon by ~11:30), so it disagreed with the sky.
            if (vu['uSnowSun']) {
                vu['uSnowSun'].value = Math.min(1, lerpScalar(PALETTE.sunIntensity, ia) / 1.85);
                vu['uSnowGlowWarm'].value.copy(this._col);
            }
        }
    }
}

function keyframe(t: number): { i: number; a: number } {
    for (let i = 0; i < TIMES.length - 1; i++) {
        if (t <= TIMES[i + 1]) {
            return { i, a: (t - TIMES[i]) / (TIMES[i + 1] - TIMES[i]) };
        }
    }
    return { i: TIMES.length - 2, a: 1 };
}

function lerpColor(arr: THREE.Color[], ia: { i: number; a: number }, out: THREE.Color): THREE.Color {
    return out.lerpColors(arr[ia.i], arr[ia.i + 1], ia.a);
}

function lerpScalar(arr: number[], ia: { i: number; a: number }): number {
    return arr[ia.i] * (1 - ia.a) + arr[ia.i + 1] * ia.a;
}
